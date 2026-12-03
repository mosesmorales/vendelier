import { randomUUID } from "node:crypto";
import { createApp } from "../dist/create-app.js";
import { parseCsvCatalog, parseJsonCatalog, planImport } from "../dist/commerce/catalog-import.js";

const flowTest = process.env.API_FLOW_TEST === "1" ? test : test.skip;

const tee = {
  sku: "TEE",
  name: "Playera básica",
  description: "Algodón",
  priceCents: 29900,
  options: [{ name: "Talla", values: ["S", "M"] }],
  variants: [
    { title: "S", sku: "TEE-S", priceCents: 29900, stock: 3, selectedOptions: { Talla: "S" } },
    { title: "M", sku: "TEE-M", priceCents: 31900, stock: 2, selectedOptions: { Talla: "M" } },
  ],
};
const mug = { sku: "MUG", name: "Taza", priceCents: 15000, stock: 10 };

describe("JSON parsing", () => {
  test("reads a whole store package and keeps only its catalogue", () => {
    const { catalog, errors } = parseJsonCatalog(JSON.stringify({
      schemaVersion: 1, store: { slug: "x" }, orders: [], products: [tee, { ...mug, handle: "taza-blanca", image: "mug.jpg" }],
      collections: [{ handle: "cocina", title: "Cocina", products: ["MUG"] }],
    }));
    expect(errors).toEqual([]);
    expect(catalog.products.map(({ row, sku, handle, handleProvided, stock }) => ({ row, sku, handle, handleProvided, stock }))).toEqual([
      { row: 1, sku: "TEE", handle: "playera-basica", handleProvided: false, stock: 5 },
      { row: 2, sku: "MUG", handle: "taza-blanca", handleProvided: true, stock: 10 },
    ]);
    expect(catalog.collections).toEqual([
      { handle: "cocina", title: "Cocina", description: "", products: ["MUG"], mode: "replace" },
    ]);
  });

  test("maps the shared validator paths to rows and fields", () => {
    const { catalog, errors } = parseJsonCatalog(JSON.stringify([
      { name: "", sku: "A", priceCents: -1, color: "rojo" },
      { ...tee, variants: [{ ...tee.variants[0], selectedOptions: { Talla: "XL" } }] },
      { ...mug, sku: "A" },
    ]));
    expect(catalog).toBeNull();
    expect(errors).toEqual(expect.arrayContaining([
      { row: 1, field: "color", message: "Campo desconocido." },
      { row: 1, field: "name", message: "No puede estar vacío." },
      { row: 1, field: "priceCents", message: expect.stringMatching(/entre 0/) },
      { row: 2, field: "variants[0].selectedOptions.Talla", message: "Debe ser uno de: S, M." },
      { row: 3, field: "sku", message: expect.stringMatching(/ya se usa en products\[0\]\.sku/) },
    ]));
    expect(errors.map(({ row }) => row)).toEqual([...errors.map(({ row }) => row)].sort((a, b) => a - b));
  });

  test("rejects invalid JSON and other shapes", () => {
    expect(parseJsonCatalog("{").errors[0]).toMatchObject({ row: 0, message: expect.stringMatching(/no es JSON/) });
    expect(parseJsonCatalog("{\"items\":[]}").errors).toEqual(expect.arrayContaining([{ row: 0, field: "items", message: "Campo desconocido." }]));
  });
});

describe("CSV parsing", () => {
  const header = "handle,name,description,sku,price,stock,collections,option1_name,option1_value,variant_sku";

  test("groups variant rows by handle and converts pesos to cents", () => {
    const csv = [
      `﻿${header}`,
      "playera,Playera básica,\"Algodón, suave\",TEE,299.90,3,ropa|basicos,Talla,S,TEE-S",
      "playera,,,,\"1,319.5\",2,,,M,TEE-M",
      "taza,Taza,\"Dice \"\"hola\"\"\nen dos líneas\",MUG,$150,10,basicos,,,",
    ].join("\r\n");
    const { catalog, errors } = parseCsvCatalog(csv);
    expect(errors).toEqual([]);
    expect(catalog.products).toEqual([
      expect.objectContaining({
        row: 2, handle: "playera", handleProvided: true, sku: "TEE", description: "Algodón, suave", priceCents: 29990, stock: 5,
        options: [{ name: "Talla", values: ["S", "M"] }],
        variants: [
          { title: "S", sku: "TEE-S", priceCents: 29990, stock: 3, selectedOptions: { Talla: "S" } },
          { title: "M", sku: "TEE-M", priceCents: 131950, stock: 2, selectedOptions: { Talla: "M" } },
        ],
      }),
      expect.objectContaining({
        row: 4, handle: "taza", sku: "MUG", description: "Dice \"hola\"\nen dos líneas", priceCents: 15000, stock: 10,
        options: [], variants: [],
      }),
    ]);
    expect(catalog.collections).toEqual([
      { handle: "ropa", title: null, description: null, products: ["TEE"], mode: "append" },
      { handle: "basicos", title: null, description: null, products: ["TEE", "MUG"], mode: "append" },
    ]);
  });

  test("uses file line numbers and CSV column names in errors", () => {
    const csv = [
      header,
      "a,A,,A1,10,1,,,,",
      "b,B,,B1,diez,1,,,,",
      "c,C,,C1,10,1,,Talla,,C1-S",
    ].join("\n");
    expect(parseCsvCatalog(csv).errors).toEqual([
      { row: 3, field: "price", message: "Escribe un importe en pesos, por ejemplo 199.90." },
      { row: 4, field: "option1_value", message: "Falta el valor de \"Talla\"." },
    ]);
    const shared = parseCsvCatalog([header, "a,A,,A1,10,1,,,,", "d,D,,D1,10,1,,Talla,S,A1"].join("\n"));
    expect(shared.errors).toEqual([{ row: 3, field: "variant_sku", message: expect.stringMatching(/"A1" ya se usa/) }]);
  });

  test("validates the header", () => {
    expect(parseCsvCatalog("name,sku,precio\n").errors).toEqual([
      { row: 1, field: "precio", message: "Columna desconocida." },
      { row: 1, field: "price", message: "Falta esta columna obligatoria." },
      { row: 1, field: "stock", message: "Falta esta columna obligatoria." },
    ]);
  });
});

test("plans products by SKU and collections by handle", () => {
  const { catalog } = parseJsonCatalog(JSON.stringify({
    products: [
      { name: "Igual", sku: "SAME", priceCents: 100, stock: 1 },
      { name: "Cambia", sku: "CHANGE", priceCents: 200, stock: 1, handle: "cambia" },
      { name: "Nuevo", sku: "NEW", priceCents: 300, stock: 1, handle: "ocupado" },
      { name: "Roba", sku: "THIEF", priceCents: 1, options: [{ name: "T", values: ["U"] }], variants: [{ title: "U", sku: "V-1", priceCents: 1, stock: 1, selectedOptions: { T: "U" } }] },
    ],
    collections: [
      { handle: "igual", title: "Igual", products: ["SAME"] },
      { handle: "nueva", title: "Nueva", products: ["NEW", "SAME"] },
    ],
  }));
  const product = (fields) => ({ description: "", stock: 1, options: [], variants: [], ...fields });
  const existing = [
    product({ id: "1", handle: "igual", name: "Igual", sku: "SAME", priceCents: 100 }),
    product({ id: "2", handle: "cambia-viejo", name: "Cambia", sku: "CHANGE", priceCents: 200 }),
    product({
      id: "3", handle: "ocupado", name: "Dueño", sku: "OWNER", priceCents: 1,
      variants: [{ id: "v", title: "U", sku: "V-1", priceCents: 1, stock: 1, selectedOptions: {} }],
    }),
  ];
  const collections = [{ id: "c", handle: "igual", title: "Igual", description: "", position: 0, products: ["SAME"] }];
  const plan = planImport(catalog, existing, collections);
  expect(plan.products.map(({ product: { sku }, action, handle }) => [sku, action, handle])).toEqual([
    ["SAME", "skip", null], ["CHANGE", "update", "cambia"], ["NEW", "create", "ocupado"], ["THIEF", "create", null],
  ]);
  expect(plan.collections.map(({ collection, action }) => [collection.handle, action])).toEqual([["igual", "skip"], ["nueva", "create"]]);
  expect(plan.errors).toEqual([
    { row: 3, field: "handle", message: "El handle \"ocupado\" ya lo usa el producto OWNER." },
    { row: 4, field: "variants[0].sku", message: "El SKU \"V-1\" ya es una variante del producto OWNER." },
  ]);
});

flowTest("imports a catalog idempotently, all or nothing, and serves it by handle and collection", async () => {
  const app = await createApp({ logger: false });
  try {
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    const suffix = randomUUID().slice(0, 8);
    const request = async (path, status, { method = "GET", body, cookie } = {}) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      if (response.status !== status) {
        throw new Error(`${method} ${path}: expected ${status}, got ${response.status} ${text}`);
      }
      return { data: text ? JSON.parse(text) : undefined, headers: response.headers };
    };
    const owner = { email: `import-${suffix}@example.com`, password: "demo-import-test-password", storeName: `Import ${suffix}`, slug: `import-${suffix}` };
    const registered = await request("/auth/register", 201, { method: "POST", body: owner });
    const cookie = registered.headers.get("set-cookie").split(";")[0];
    const importCatalog = (content, dryRun, format = "json") =>
      request("/studio/catalog/import", 200, { method: "POST", cookie, body: { format, content, dryRun } });
    const overview = async () => (await request("/studio/overview", 200, { cookie })).data.products;

    await request("/studio/catalog/import", 401, { method: "POST", body: { format: "json", content: "[]", dryRun: true } });
    await request("/studio/catalog/import", 400, { method: "POST", cookie, body: { format: "xml", content: "", dryRun: true } });

    const file = JSON.stringify({
      products: [tee, { ...mug, handle: "taza-blanca" }],
      collections: [{ handle: "basicos", title: "Básicos", description: "Lo esencial", products: ["MUG", "TEE"] }],
    });
    const preview = (await importCatalog(file, true)).data;
    expect(preview).toEqual({
      dryRun: true, applied: false, summary: { create: 2, update: 0, skip: 0 }, errors: [],
      items: [
        { row: 1, sku: "TEE", name: "Playera básica", action: "create" },
        { row: 2, sku: "MUG", name: "Taza", action: "create" },
      ],
      collections: [{ handle: "basicos", title: "Básicos", action: "create" }],
    });
    expect(await overview()).toEqual([]);

    expect((await importCatalog(file, false)).data).toMatchObject({ applied: true, summary: { create: 2 } });
    expect((await importCatalog(file, false)).data).toMatchObject({
      applied: true, summary: { create: 0, update: 0, skip: 2 }, collections: [{ handle: "basicos", action: "skip" }],
    });
    let products = await overview();
    const imported = products.find((product) => product.sku === "TEE");
    expect(imported).toMatchObject({ handle: "playera-basica", stock: 5, priceCents: 29900 });
    expect(products.find((product) => product.sku === "MUG")).toMatchObject({ handle: "taza-blanca" });

    // Update: swap the variant titles (unique per product), change the mug's price and keep the handle.
    const updated = {
      products: [
        { ...tee, variants: [
          { ...tee.variants[0], title: "M", stock: 4 },
          { ...tee.variants[1], title: "S" },
        ] },
        { ...mug, priceCents: 16000 },
      ],
    };
    expect((await importCatalog(JSON.stringify(updated), false)).data).toMatchObject({ applied: true, summary: { update: 2 } });
    products = await overview();
    expect(products.find((product) => product.sku === "TEE")).toMatchObject({ stock: 6 });
    expect(products.find((product) => product.sku === "MUG")).toMatchObject({ priceCents: 16000, handle: "taza-blanca" });

    // All or nothing: one bad row blocks the whole file.
    const broken = JSON.stringify([{ ...mug, priceCents: 17000 }, { name: "", sku: "BAD", priceCents: 1 }]);
    expect((await importCatalog(broken, false)).data).toMatchObject({ applied: false, errors: [{ row: 2, field: "name" }, { row: 2, field: "handle" }] });
    expect((await overview()).find((product) => product.sku === "MUG")).toMatchObject({ priceCents: 16000 });

    // CSV adds products to collections (creating missing ones) without removing anything.
    const csv = "name,sku,price,stock,collections\nTaza,MUG,160,10,cocina|basicos\nPlato,PLATE,99.5,4,cocina";
    expect((await importCatalog(csv, false, "csv")).data).toMatchObject({
      applied: true, summary: { create: 1, update: 0, skip: 1 },
      collections: [{ handle: "cocina", title: "Cocina", action: "create" }, { handle: "basicos", title: "Básicos", action: "skip" }],
    });

    // Storefront: product by handle, collections and paginated collection pages.
    await request(`/store/${owner.slug}/collections`, 404);
    await request("/studio/publish", 200, { method: "POST", cookie });
    const byHandle = (await request(`/store/${owner.slug}/products/playera-basica`, 200)).data;
    expect(byHandle.tenant.slug).toBe(owner.slug);
    expect(byHandle.product).toMatchObject({ sku: "TEE", handle: "playera-basica" });
    expect(byHandle).toHaveProperty("theme");
    await request(`/store/${owner.slug}/products/no-existe`, 404);
    await request(`/store/${owner.slug}/products/NO_VALIDO`, 404);

    const { data: list } = await request(`/store/${owner.slug}/collections`, 200);
    expect(list.collections).toEqual([
      { handle: "basicos", title: "Básicos", description: "Lo esencial", imageId: null, productCount: 2 },
      { handle: "cocina", title: "Cocina", description: "", imageId: null, productCount: 2 },
    ]);
    const { data: page1 } = await request(`/store/${owner.slug}/collections/basicos?pageSize=1`, 200);
    expect(page1).toMatchObject({ collection: { handle: "basicos", title: "Básicos" }, page: 1, pageSize: 1, total: 2 });
    expect(page1.products.map(({ sku }) => sku)).toEqual(["MUG"]);
    const { data: page2 } = await request(`/store/${owner.slug}/collections/basicos?page=2&pageSize=1`, 200);
    expect(page2.products.map(({ sku }) => sku)).toEqual(["TEE"]);
    const { data: beyond } = await request(`/store/${owner.slug}/collections/basicos?page=9`, 200);
    expect(beyond).toMatchObject({ products: [], total: 2, pageSize: 24 });
    await request(`/store/${owner.slug}/collections/basicos?pageSize=49`, 400);
    await request(`/store/${owner.slug}/collections/nada`, 404);

    // Variants with orders cannot be dropped by an import.
    const tee6 = (await overview()).find((product) => product.sku === "TEE");
    const variantM = tee6.variants.find((variant) => variant.sku === "TEE-M");
    await request(`/store/${owner.slug}/checkout`, 201, {
      method: "POST",
      body: {
        checkoutKey: randomUUID(), payment: "approved",
        items: [{ productId: tee6.id, variantId: variantM.id, quantity: 1 }],
        customer: { name: "Demo", email: "buyer@example.com", address: "Ficticia 1" },
      },
    });
    const withoutM = { ...tee, options: [{ name: "Talla", values: ["S"] }], variants: [tee.variants[0]] };
    const blocked = (await importCatalog(JSON.stringify([withoutM]), true)).data;
    expect(blocked.errors).toEqual([{ row: 1, field: "variants", message: expect.stringMatching(/TEE-M ya tiene pedidos/) }]);

    // A large file goes through the dedicated body limit.
    const big = ["name,description,sku,price,stock", ...Array.from({ length: 500 }, (_, index) => `Producto ${index},${"x".repeat(250)},CSV-${index},10.50,1`)].join("\n");
    expect(big.length).toBeGreaterThan(100 * 1024);
    expect((await importCatalog(big, true, "csv")).data).toMatchObject({ summary: { create: 500 }, errors: [] });
  } finally {
    await app.close();
  }
});
