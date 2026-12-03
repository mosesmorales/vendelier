import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCatalogPayload, parseStorePackage, slugify } from "../src/store-package.js";
import { listStoreSlugs, loadStorePackage } from "./demo-stores.js";

const minimal = () => ({
  schemaVersion: 1,
  store: { slug: "tienda", name: "Tienda", ownerEmail: "owner@tienda.mx", colors: { accent: "#112233", surface: "#FFFFFF" } },
  products: [
    {
      sku: "TEE",
      name: "Playera Básica",
      priceCents: 19900,
      options: [{ name: "Talla", values: ["CH", "M"] }],
      variants: [
        { title: "CH", sku: "TEE-CH", priceCents: 19900, stock: 2, selectedOptions: { Talla: "CH" } },
        { title: "M", sku: "TEE-M", priceCents: 19900, stock: 3, selectedOptions: { Talla: "M" } },
      ],
    },
    { sku: "MUG", name: "Taza Café", priceCents: 9900, stock: 4 },
  ],
  collections: [{ handle: "basicos", title: "Básicos", products: ["TEE", "MUG"] }],
  orders: [{ suffix: "1", status: "pending", daysAgo: 0, customer: { name: "A", email: "a@b.mx", address: "X" }, items: [{ sku: "TEE-M", quantity: 1 }] }],
});

test("los paquetes demo del repositorio son válidos", () => {
  const slugs = listStoreSlugs();
  assert.deepEqual(slugs, ["bloom", "casa-studio", "urban-kicks"]);
  for (const slug of slugs) {
    const { data } = loadStorePackage(slug);
    assert.equal(data.store.slug, slug);
    for (const product of data.products) {
      if (product.variants.length > 0) {
        assert.equal(product.stock, product.variants.reduce((sum, variant) => sum + variant.stock, 0));
      }
    }
  }
});

test("normaliza valores por defecto: handle, stock con variantes, tema y listas", () => {
  const result = parseStorePackage(minimal());
  assert.equal(result.ok, true);
  const value = result.value!;
  assert.equal(value.products[0].handle, "playera-basica");
  assert.equal(value.products[0].stock, 5);
  assert.equal(value.products[1].description, "");
  assert.equal(value.products[1].image, null);
  assert.deepEqual(value.theme, { id: "atelier", version: "1.0.0", config: {} });
  assert.deepEqual(value.assets, { logo: null, banner: null });
});

test("rechaza referencias cruzadas inválidas con rutas precisas", () => {
  const input = minimal();
  input.products[1].sku = "TEE-M"; // choca con una variante
  input.products[0].variants[1].selectedOptions = { Talla: "XL" };
  input.collections[0].products.push("NOPE");
  input.orders[0].items.push({ sku: "TEE", quantity: 1 }); // producto con variantes
  const result = parseStorePackage(input);
  assert.equal(result.ok, false);
  const paths = result.errors.map((error) => error.path);
  assert.ok(paths.includes("products[1].sku"), paths.join());
  assert.ok(paths.includes("products[0].variants[1].selectedOptions.Talla"), paths.join());
  assert.ok(paths.includes("collections[0].products[2]"), paths.join());
  assert.ok(paths.includes("orders[0].items[1].sku"), paths.join());
});

test("rechaza campos desconocidos, stock incoherente y archivos con rutas", () => {
  const input = minimal() as Record<string, unknown> & ReturnType<typeof minimal>;
  (input.products[0] as Record<string, unknown>).stock = 99;
  (input.products[1] as Record<string, unknown>).image = "../secreto.jpg";
  (input.store as Record<string, unknown>).extra = true;
  const result = parseStorePackage(input);
  assert.equal(result.ok, false);
  const paths = result.errors.map((error) => error.path);
  assert.ok(paths.includes("products[0].stock"));
  assert.ok(paths.includes("products[1].image"));
  assert.ok(paths.includes("store.extra"));
});

test("el payload de importación usa las mismas reglas que store.json", () => {
  const { products, collections } = minimal();
  assert.equal(parseCatalogPayload({ products, collections }).ok, true);
  const bad = parseCatalogPayload({ products: [{ sku: "A", name: "A", priceCents: -1 }] });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors[0].path, "products[0].priceCents");
});

test("slugify quita acentos y signos", () => {
  assert.equal(slugify("Lámpara Mesa Arcilla"), "lampara-mesa-arcilla");
  assert.equal(slugify("  Set 2 Tazas — Gres!  "), "set-2-tazas-gres");
  assert.equal(slugify("Ñandú & Cía."), "nandu-cia");
});
