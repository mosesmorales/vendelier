import { randomUUID } from "node:crypto";
import { createApp } from "../dist/create-app.js";

const flowTest = process.env.API_FLOW_TEST === "1" ? test : test.skip;

async function withApp(run) {
  const app = await createApp({ logger: false });
  try {
    await app.listen(0, "127.0.0.1");
    const base = await app.getUrl();
    const request = async (path, status, { method = "GET", body, cookie, headers } = {}) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      if (response.status !== status) {
        throw new Error(`${method} ${path}: expected ${status}, got ${response.status} ${text}`);
      }
      return { data: text ? JSON.parse(text) : undefined, headers: response.headers };
    };
    const register = async (label) => {
      const suffix = randomUUID().slice(0, 8);
      const owner = {
        email: `${label}-${suffix}@example.com`,
        password: "demo-checkout-test-password",
        storeName: `Fixture ${label} ${suffix}`,
        slug: `${label}-${suffix}`,
      };
      const response = await request("/auth/register", 201, { method: "POST", body: owner });
      return { ...owner, cookie: response.headers.get("set-cookie").split(";")[0] };
    };
    await run({ request, register });
  } finally {
    await app.close();
  }
}

const customer = { name: "Demo buyer", email: "buyer@example.com", address: "A fictional address" };
const checkoutBody = (items) => ({ checkoutKey: randomUUID(), items, customer, payment: "approved" });

flowTest("manages product variants and sells them with per-variant stock", async () => {
  await withApp(async ({ request, register }) => {
    const owner = await register("variants");
    const other = await register("variants-other");
    const { cookie } = owner;

    const options = [{ name: "Talla", values: ["S", "M"] }];
    const base = { name: "Playera", description: "Con tallas", sku: "TEE", priceCents: 1000, stock: 0, options };
    const small = { title: "S", sku: "TEE-S", priceCents: 1200, stock: 2, selectedOptions: { Talla: "S" } };
    const medium = { title: "M", sku: "TEE-M", priceCents: 1300, stock: 1, selectedOptions: { Talla: "M" } };

    // Variants must be consistent with the declared options.
    await request("/studio/products", 400, {
      method: "POST", cookie,
      body: { ...base, variants: [{ ...small, selectedOptions: { Talla: "XL" } }] },
    });
    await request("/studio/products", 400, {
      method: "POST", cookie,
      body: { ...base, variants: [small, { ...medium, selectedOptions: { Talla: "S" } }] },
    });

    const { data: product } = await request("/studio/products", 201, {
      method: "POST", cookie, body: { ...base, variants: [small, medium] },
    });
    expect(product.stock).toBe(3);
    expect(product.options).toMatchObject([{ name: "Talla", values: ["S", "M"] }]);
    expect(product.variants.map(({ sku, stock }) => ({ sku, stock }))).toEqual(
      expect.arrayContaining([{ sku: "TEE-S", stock: 2 }, { sku: "TEE-M", stock: 1 }]),
    );
    const variantS = product.variants.find(({ sku }) => sku === "TEE-S");
    const variantM = product.variants.find(({ sku }) => sku === "TEE-M");

    // Another store can neither edit nor see the product.
    await request(`/studio/products/${product.id}`, 404, { method: "PATCH", body: { variants: [] }, cookie: other.cookie });

    await request("/studio/publish", 200, { method: "POST", cookie });
    const checkoutPath = `/store/${owner.slug}/checkout`;

    // A product with variants can only be bought through one of them.
    await request(checkoutPath, 400, {
      method: "POST", body: checkoutBody([{ productId: product.id, quantity: 1 }]),
    });
    // A variant must belong to the requested product.
    await request(checkoutPath, 409, {
      method: "POST", body: checkoutBody([{ productId: product.id, variantId: randomUUID(), quantity: 1 }]),
    });

    const order = (await request(checkoutPath, 201, {
      method: "POST", body: checkoutBody([{ productId: product.id, variantId: variantS.id, quantity: 2 }]),
    })).data;
    expect(order).toMatchObject({
      totalCents: 2400,
      items: [{ name: "Playera", variantTitle: "S", sku: "TEE-S", quantity: 2, priceCents: 1200 }],
    });
    await request(checkoutPath, 409, {
      method: "POST", body: checkoutBody([{ productId: product.id, variantId: variantS.id, quantity: 1 }]),
    });

    const { data: store } = await request(`/store/${owner.slug}`, 200);
    const stored = store.products.find(({ id }) => id === product.id);
    expect(stored.stock).toBe(1);
    expect(stored.variants.find(({ id }) => id === variantS.id).stock).toBe(0);
    expect(stored.variants.find(({ id }) => id === variantM.id).stock).toBe(1);

    // A variant that already has orders cannot be dropped; the others can still be edited.
    await request(`/studio/products/${product.id}`, 409, {
      method: "PATCH", cookie, body: { variants: [{ ...variantM, stock: 5 }] },
    });
    const { data: updated } = await request(`/studio/products/${product.id}`, 200, {
      method: "PATCH", cookie, body: { variants: [{ ...variantS, stock: 0 }, { ...variantM, stock: 5 }] },
    });
    expect(updated.stock).toBe(5);

    // Products with orders cannot be deleted, products without orders can.
    await request(`/studio/products/${product.id}`, 409, { method: "DELETE", cookie });
    const { data: spare } = await request("/studio/products", 201, {
      method: "POST", cookie, body: { name: "Gorra", description: "", sku: "CAP", priceCents: 500, stock: 4 },
    });
    await request(`/studio/products/${spare.id}`, 404, { method: "DELETE", cookie: other.cookie });
    await request(`/studio/products/${spare.id}`, 204, { method: "DELETE", cookie });
  });
}, 60_000);

flowTest("lets platform admins list, suspend and reactivate stores with an audit trail", async () => {
  await withApp(async ({ request, register }) => {
    const admin = { headers: { Authorization: `Bearer ${process.env.DEMO_ADMIN_TOKEN}` } };
    const owner = await register("platform");
    await request("/studio/publish", 200, { method: "POST", cookie: owner.cookie });

    await request("/platform/tenants", 401);
    await request("/platform/audit-logs", 401);
    await request(`/platform/tenants/${owner.slug}`, 401, { method: "PATCH", body: { status: "suspended" } });

    const listed = (await request(`/platform/tenants?q=${owner.slug}`, 200, admin)).data;
    expect(listed).toEqual([{ slug: owner.slug, name: owner.storeName, published: true, status: "active" }]);
    expect((await request(`/platform/tenants?status=suspended&q=${owner.slug}`, 200, admin)).data).toEqual([]);
    await request("/platform/tenants?status=deleted", 400, admin);

    await request(`/platform/tenants/${owner.slug}`, 400, { method: "PATCH", body: { status: "banned" }, ...admin });
    await request("/platform/tenants/no-such-store", 404, { method: "PATCH", body: { status: "suspended" }, ...admin });

    const suspended = await request(`/platform/tenants/${owner.slug}`, 200, {
      method: "PATCH", body: { status: "suspended", reason: "Chargebacks" }, ...admin,
    });
    expect(suspended.data).toEqual({ slug: owner.slug, name: owner.storeName, published: true, status: "suspended" });
    await request(`/store/${owner.slug}`, 404);
    await request("/studio/overview", 401, { cookie: owner.cookie });
    expect((await request(`/platform/tenants?status=suspended&q=${owner.slug}`, 200, admin)).data).toHaveLength(1);

    // Newest entry for this store, regardless of what other stores (or the seed) logged.
    const afterSuspend = (await request("/platform/audit-logs?limit=200", 200, admin)).data
      .filter(({ targetSlug }) => targetSlug === owner.slug);
    expect(afterSuspend[0]).toMatchObject({
      actor: "demo-admin",
      action: "tenant.suspended",
      targetSlug: owner.slug,
      details: { status: "suspended", reason: "Chargebacks" },
    });

    // The legacy route keeps working and is audited as well.
    await request(`/platform/tenants/${owner.slug}/status`, 200, {
      method: "PATCH", body: { status: "active" }, ...admin,
    });
    await request(`/store/${owner.slug}`, 200);
    await request("/studio/overview", 200, { cookie: owner.cookie });

    const trail = (await request("/platform/audit-logs", 200, admin)).data
      .filter(({ targetSlug }) => targetSlug === owner.slug)
      .map(({ action }) => action);
    expect(trail).toEqual(["tenant.activated", "tenant.suspended"]);
    await request("/platform/audit-logs?limit=0", 400, admin);

    const overview = (await request("/platform/overview", 200, admin)).data;
    expect(overview.auditLogs.some(({ targetSlug }) => targetSlug === owner.slug)).toBe(true);
  });
}, 60_000);
