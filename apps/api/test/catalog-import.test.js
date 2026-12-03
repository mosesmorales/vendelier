import { randomUUID } from "node:crypto";
import { createApp } from "../dist/create-app.js";
import { parseCsvCatalog, parseJsonCatalog, planImport } from "../dist/commerce/catalog-import.js";

const flowTest = process.env.API_FLOW_TEST === "1" ? test : test.skip;

const tee = {
  name: "Playera básica",
  description: "Algodón",
  sku: "TEE",
  options: [{ name: "Talla", values: ["S", "M"] }],
  variants: [
    { sku: "TEE-S", priceCents: 29900, stock: 3, selectedOptions: { Talla: "S" } },
    { sku: "TEE-M", priceCents: 31900, stock: 2, selectedOptions: { Talla: "M" } },
  ],
};

describe("JSON parsing", () => {
  test("reads a store package, derives variant titles, price and stock", () => {
    const { products, errors } = parseJsonCatalog(JSON.stringify({ store: { slug: "x" }, products: [tee] }));
    expect(errors).toEqual([]);
    expect(products[0]).toMatchObject({
      row: 1, sku: "TEE", priceCents: 29900, stock: 5,
      variants: [{ title: "S", sku: "TEE-S" }, { title: "M", sku: "TEE-M" }],
    });
  });

  test("reports each problem with its row and field", () => {
    const { products, errors } = parseJsonCatalog(JSON.stringify([
      { name: "", sku: "A", priceCents: -1, stock: 1, color: "red" },
      { ...tee, variants: [{ ...tee.variants[0], selectedOptions: { Talla: "XL" } }] },
      { name: "Otro", sku: "A", priceCents: 100, stock: 1 },
      { name: "Con handle", sku: "B", priceCents: 100, stock: 1, handle: "No Válido" },
    ]));
    // Rows that fail field validation are left out; cross-row problems keep the row in the plan for the preview.
    expect(products.map(({ row }) => row)).toEqual([2, 3]);
    expect(errors).toEqual([
      { row: 1, field: "color", message: "Unknown field." },
      { row: 1, field: "name", message: "Is required." },
      { row: 1, field: "priceCents", message: expect.stringMatching(/whole number/) },
      { row: 2, field: "variants[0].selectedOptions", message: expect.stringMatching(/not listed/) },
      { row: 4, field: "handle", message: expect.stringMatching(/lowercase/) },
    ]);
  });

  test("rejects repeated SKUs inside the file", () => {
    const simple = { name: "A", sku: "SAME", priceCents: 1, stock: 1 };
    const { errors } = parseJsonCatalog(JSON.stringify([simple, simple]));
    expect(errors).toEqual([{ row: 2, field: "sku", message: "Repeats the SKU of row 1." }]);
  });

  test("rejects invalid JSON and other shapes", () => {
    expect(parseJsonCatalog("{").errors[0]).toMatchObject({ row: 0 });
    expect(parseJsonCatalog("{\"items\":[]}").errors[0]).toMatchObject({ row: 0, field: "products" });
  });
});

describe("CSV parsing", () => {
  const header = "handle,name,description,sku,price,stock,collections,option1_name,option1_value,variant_sku";

  test("groups variant rows by handle and converts pesos to cents", () => {
    const csv = [
      `﻿${header}`,
      "playera,Playera básica,\"Algodón, suave\",TEE,299.90,3,ropa|basicos,Talla,S,TEE-S",
      "playera,,,,\"1,319.5\",2,,,M,TEE-M",
      "taza,Taza,\"Dice \"\"hola\"\"\nen dos líneas\",MUG,$150,10,,,,",
    ].join("\r\n");
    const { products, errors } = parseCsvCatalog(csv);
    expect(errors).toEqual([]);
    expect(products).toEqual([
      expect.objectContaining({
        row: 2, handle: "playera", sku: "TEE", description: "Algodón, suave", priceCents: 29990, stock: 5,
        collections: ["ropa", "basicos"], options: [{ name: "Talla", values: ["S", "M"] }],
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
  });

  test("uses file line numbers in errors", () => {
    const csv = [
      header,
      "a,A,,A1,10,1,,,,",
      "b,B,,B1,diez,1,,,,",
      "c,C,,C1,10,1,,Talla,,C1-S",
    ].join("\n");
    const { errors } = parseCsvCatalog(csv);
    expect(errors).toEqual([
      { row: 3, field: "price", message: "Expected an amount in pesos such as 199.90." },
      { row: 4, field: "option1_value", message: "A value for \"Talla\" is required." },
    ]);
  });

  test("validates the header", () => {
    expect(parseCsvCatalog("name,sku,precio\n").errors).toEqual([
      { row: 1, field: "precio", message: "Unknown column." },
      { row: 1, field: "price", message: "Missing required column." },
      { row: 1, field: "stock", message: "Missing required column." },
    ]);
  });
});

test("plans create, update and skip by SKU", () => {
  const { products } = parseJsonCatalog(JSON.stringify([
    { name: "Igual", sku: "SAME", priceCents: 100, stock: 1 },
    { name: "Cambia", sku: "CHANGE", priceCents: 200, stock: 1 },
    { name: "Nuevo", sku: "NEW", priceCents: 300, stock: 1, variants: [] },
    { name: "Roba", sku: "THIEF", options: [{ name: "T", values: ["U"] }], variants: [{ sku: "V-1", priceCents: 1, stock: 1, selectedOptions: { T: "U" } }] },
  ]));
  const existing = [
    { id: "1", name: "Igual", description: "", sku: "SAME", priceCents: 100, stock: 1, options: [], variants: [] },
    { id: "2", name: "Cambia", description: "", sku: "CHANGE", priceCents: 100, stock: 1, options: [], variants: [] },
    {
      id: "3", name: "Dueño", description: "", sku: "OWNER", priceCents: 1, stock: 1, options: [],
      variants: [{ id: "v", title: "U", sku: "V-1", priceCents: 1, stock: 1, selectedOptions: {} }],
    },
  ];
  const { plan, errors } = planImport(products, existing);
  expect(plan.map(({ product, action }) => [product.sku, action])).toEqual([
    ["SAME", "skip"], ["CHANGE", "update"], ["NEW", "create"], ["THIEF", "create"],
  ]);
  expect(errors).toEqual([{ row: 4, field: "variants[0].sku", message: expect.stringMatching(/belongs to product OWNER/) }]);
});

flowTest("imports a catalog idempotently, all or nothing", async () => {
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
    const importCatalog = (content, dryRun, format = "json", status = 200, as = cookie) =>
      request("/studio/catalog/import", status, { method: "POST", cookie: as, body: { format, content, dryRun } });

    await request("/studio/catalog/import", 401, { method: "POST", body: { format: "json", content: "[]", dryRun: true } });
    await request("/studio/catalog/import", 400, { method: "POST", cookie, body: { format: "xml", content: "", dryRun: true } });

    const mug = { name: "Taza", description: "", sku: "MUG", priceCents: 15000, stock: 10 };
    const file = JSON.stringify({ products: [tee, mug] });

    const preview = (await importCatalog(file, true)).data;
    expect(preview).toMatchObject({ dryRun: true, applied: false, summary: { create: 2, update: 0, skip: 0 }, errors: [] });
    expect(preview.items).toEqual([
      { row: 1, sku: "TEE", name: "Playera básica", action: "create" },
      { row: 2, sku: "MUG", name: "Taza", action: "create" },
    ]);
    expect((await request("/studio/overview", 200, { cookie })).data.products).toEqual([]);

    expect((await importCatalog(file, false)).data).toMatchObject({ applied: true, summary: { create: 2, update: 0, skip: 0 } });
    expect((await importCatalog(file, false)).data).toMatchObject({ applied: true, summary: { create: 0, update: 0, skip: 2 } });
    let products = (await request("/studio/overview", 200, { cookie })).data.products;
    const imported = products.find((product) => product.sku === "TEE");
    expect(imported).toMatchObject({ stock: 5, priceCents: 29900 });
    expect(imported.variants.map((variant) => [variant.sku, variant.title, variant.stock]).sort())
      .toEqual([["TEE-M", "M", 2], ["TEE-S", "S", 3]]);

    // Update: swap the variant titles (unique per product), drop one variant and change the mug's price.
    const updated = {
      products: [
        { ...tee, options: [{ name: "Talla", values: ["M", "S", "L"] }], variants: [
          { sku: "TEE-S", title: "M", priceCents: 29900, stock: 4, selectedOptions: { Talla: "S" } },
          { sku: "TEE-M", title: "S", priceCents: 31900, stock: 2, selectedOptions: { Talla: "M" } },
        ] },
        { ...mug, priceCents: 16000 },
      ],
    };
    expect((await importCatalog(JSON.stringify(updated), false)).data).toMatchObject({ applied: true, summary: { update: 2 } });
    products = (await request("/studio/overview", 200, { cookie })).data.products;
    expect(products.find((product) => product.sku === "TEE")).toMatchObject({ stock: 6 });
    expect(products.find((product) => product.sku === "MUG")).toMatchObject({ priceCents: 16000 });

    // All or nothing: one bad row blocks the whole file.
    const broken = JSON.stringify([{ ...mug, priceCents: 17000 }, { name: "", sku: "BAD", priceCents: 1, stock: 1 }]);
    const rejected = (await importCatalog(broken, false)).data;
    expect(rejected).toMatchObject({ applied: false, errors: [{ row: 2, field: "name" }] });
    products = (await request("/studio/overview", 200, { cookie })).data.products;
    expect(products.find((product) => product.sku === "MUG")).toMatchObject({ priceCents: 16000 });

    // Variants with orders cannot be dropped by an import.
    await request("/studio/publish", 200, { method: "POST", cookie });
    const tee6 = products.find((product) => product.sku === "TEE");
    const variantM = tee6.variants.find((variant) => variant.sku === "TEE-M");
    await request(`/store/${owner.slug}/checkout`, 201, {
      method: "POST",
      body: {
        checkoutKey: randomUUID(), payment: "approved",
        items: [{ productId: tee6.id, variantId: variantM.id, quantity: 1 }],
        customer: { name: "Demo", email: "buyer@example.com", address: "Ficticia 1" },
      },
    });
    const withoutM = { ...tee, variants: [tee.variants[0]] };
    const blocked = (await importCatalog(JSON.stringify([withoutM]), true)).data;
    expect(blocked.errors).toEqual([{ row: 1, field: "variants", message: expect.stringMatching(/TEE-M already has orders/) }]);

    // CSV works the same way, and a large file goes through the dedicated body limit.
    const csv = ["name,sku,price,stock", ...Array.from({ length: 900 }, (_, index) => `Producto ${index} ${"x".repeat(100)},CSV-${index},10.50,1`)].join("\n");
    expect(csv.length).toBeGreaterThan(100 * 1024);
    expect((await importCatalog(csv, true, "csv")).data).toMatchObject({ summary: { create: 900 }, errors: [] });

  } finally {
    await app.close();
  }
});
