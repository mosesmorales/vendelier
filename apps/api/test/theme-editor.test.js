import { randomUUID } from "node:crypto";
import { createApp } from "../dist/create-app.js";
import { MediaStorageService } from "../dist/media/media-storage.service.js";

const flowTest = process.env.API_FLOW_TEST === "1" ? test : test.skip;

flowTest("persists theme drafts, publishes immutable revisions and rolls back per store", async () => {
  const app = await createApp({ logger: false }, { globalPrefix: "api", corsOrigins: [] });
  const storage = app.get(MediaStorageService);
  const files = new Map();
  const webpFixture = Buffer.from("test-image-theme");
  storage.importImage = async (tenantId, id) => {
    files.set(`${tenantId}/${id}`, webpFixture);
    return webpFixture.length;
  };
  storage.readImage = async (tenantId, id) => {
    const file = files.get(`${tenantId}/${id}`);
    if (!file) {
      throw new Error("Unexpected media storage key.");
    }
    return file;
  };

  try {
    await app.listen(0, "127.0.0.1");
    const base = `${await app.getUrl()}/api`;
    const request = async (path, status, { method = "GET", body, cookie } = {}) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      if (response.status !== status) {
        throw new Error(`${method} ${path}: expected ${status}, got ${response.status} ${text}`);
      }
      const isJson = response.headers.get("content-type")?.startsWith("application/json");
      return { data: text && isJson ? JSON.parse(text) : text, headers: response.headers };
    };

    const register = async () => {
      const slug = `theme-${randomUUID().slice(0, 12)}`;
      const owner = { email: `${slug}@example.com`, password: "demo-theme-test-password", storeName: `Theme fixture ${slug}`, slug };
      const { headers } = await request("/auth/register", 201, { method: "POST", body: owner });
      const cookie = headers.get("set-cookie").split(";")[0];
      await request("/studio/publish", 200, { method: "POST", cookie });
      return { slug, storeName: owner.storeName, cookie };
    };

    const owner = await register();
    const other = await register();
    const { cookie } = owner;
    const editor = (extra = {}) => ({ cookie, ...extra });
    const storePath = `/store/${owner.slug}`;

    // Anonymous visitors cannot read or write the editor.
    await request("/studio/theme", 401);
    await request("/studio/theme/draft", 401, { method: "PUT", body: { version: 0, config: {} } });
    await request("/studio/theme/preview", 401);

    // First read creates the draft from the theme defaults; nothing is published yet.
    const { data: initial } = await request("/studio/theme", 200, editor());
    expect(initial.descriptor.manifest).toMatchObject({ id: "atelier", templates: ["index", "product"], groups: ["header", "footer"] });
    expect(Object.keys(initial.descriptor.sections)).toEqual(expect.arrayContaining(["hero", "featured-products", "product-main", "header"]));
    expect(initial).toMatchObject({ version: 0, published: null, history: [] });
    expect(initial.draft.number).toBe(1);
    expect(initial.draft.config).toEqual(initial.descriptor.defaults);
    const defaults = await request(`${storePath}/atelier`, 200);
    expect(defaults.data).toContain("Descubre nuestra colección");

    // Saving a draft changes the preview, not the live store.
    const edited = structuredClone(initial.draft.config);
    edited.templates.index.sections.hero_01.settings.title = "Oferta <hoy> & más";
    edited.templates.index.sections.text_01 = { type: "rich-text", settings: { heading: "Quiénes somos", body: "Hecho a mano", alignment: "center" } };
    edited.templates.index.order = ["text_01", "featured_01", "hero_01"];
    edited.settings.headingFont = "serif";
    const { data: saved } = await request("/studio/theme/draft", 200, { method: "PUT", body: { version: 0, config: edited }, cookie });
    expect(saved.version).toBe(1);
    expect(saved.published).toBeNull();
    expect(saved.draft.config).toEqual(edited);
    const draftPreview = await request("/studio/theme/preview", 200, editor());
    expect(draftPreview.headers.get("content-security-policy")).toContain("sandbox");
    expect(draftPreview.headers.get("cache-control")).toBe("private, no-store");
    expect(draftPreview.data).toContain("Oferta &lt;hoy&gt; &amp; más");
    expect(draftPreview.data.indexOf("Quiénes somos")).toBeLessThan(draftPreview.data.indexOf("Oferta &lt;hoy&gt;"));
    expect((await request(`${storePath}/atelier`, 200)).data).not.toContain("Oferta");

    // Stale versions and invalid content are rejected without side effects.
    await request("/studio/theme/draft", 409, { method: "PUT", body: { version: 0, config: edited }, cookie });
    await request("/studio/theme/publish", 409, { method: "POST", body: { version: 0 }, cookie });
    const invalid = structuredClone(edited);
    invalid.templates.index.sections.hero_01.settings.buttonUrl = "javascript:alert(1)";
    invalid.templates.index.sections.ghost = { type: "nope", settings: {} };
    invalid.templates.index.order.push("ghost");
    const { data: rejected } = await request("/studio/theme/draft", 400, { method: "PUT", body: { version: 1, config: invalid }, cookie });
    expect(rejected.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(["templates.index.sections.hero_01.settings.buttonUrl", "templates.index.sections.ghost"]),
    );
    await request("/studio/theme/draft", 400, { method: "PUT", body: { version: 1, config: "nope" }, cookie });
    await request("/studio/theme/draft", 400, { method: "PUT", body: { version: -1, config: {} }, cookie });
    expect((await request("/studio/theme", 200, editor())).data.version).toBe(1);

    // Two simultaneous edits from the same version: exactly one wins.
    const racing = [1, 2].map((n) => {
      const config = structuredClone(edited);
      config.templates.index.sections.hero_01.settings.subtitle = `Edición ${n}`;
      return fetch(`${base}/studio/theme/draft`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ version: 1, config }),
      }).then((response) => response.status);
    });
    expect((await Promise.all(racing)).sort()).toEqual([200, 409]);
    const { data: afterRace } = await request("/studio/theme", 200, editor());
    expect(afterRace.version).toBe(2);

    // An image from another store cannot be referenced; an own image can, and is public only once published.
    const upload = { method: "POST", body: { url: "https://images.example.test/fixture.png" } };
    const { data: foreignImage } = await request("/studio/media", 201, { ...upload, cookie: other.cookie });
    const { data: heroImage } = await request("/studio/media", 201, { ...upload, cookie });
    const withImage = structuredClone(afterRace.draft.config);
    withImage.templates.index.sections.hero_01.settings.image = foreignImage.id;
    await request("/studio/theme/draft", 404, { method: "PUT", body: { version: afterRace.version, config: withImage }, cookie });
    withImage.templates.index.sections.hero_01.settings.image = heroImage.id;
    const { data: withImageState } = await request("/studio/theme/draft", 200, {
      method: "PUT", body: { version: afterRace.version, config: withImage }, cookie,
    });
    await request(`${storePath}/media/${heroImage.id}`, 404);
    expect((await request("/studio/theme/preview", 200, editor())).data).toContain(`/api/studio/media/${heroImage.id}`);

    // Publishing freezes the draft, opens a new one, and serves the live store from it.
    const { data: first } = await request("/studio/theme/publish", 200, { method: "POST", body: { version: withImageState.version }, cookie });
    expect(first.published).toMatchObject({ number: 2, restoredFromNumber: null });
    expect(initial.nextVersion).toBe(2);
    expect(first.nextVersion).toBe(3);
    expect(first.published.config).toEqual(withImage);
    expect(first.draft.number).toBe(1);
    expect(first.draft.config).toEqual(withImage);
    expect(first.history.map((item) => item.number)).toEqual([2]);
    const live = await request(`${storePath}/atelier`, 200);
    expect(live.data).toContain("Oferta &lt;hoy&gt; &amp; más");
    expect(live.data).toContain(`/api${storePath}/media/${heroImage.id}`);
    expect(live.data.indexOf("Quiénes somos")).toBeLessThan(live.data.indexOf("Oferta &lt;hoy&gt;"));
    expect(live.data).toContain("heading-font-serif");
    expect((await request(`${storePath}/media/${heroImage.id}`, 200)).data).toBe(webpFixture.toString());
    await request(`/store/${other.slug}/media/${heroImage.id}`, 404);

    // Later edits stay in the draft until published; a second publication keeps history linear.
    const second = structuredClone(first.draft.config);
    second.templates.index.sections.hero_01.settings.title = "Segunda versión";
    second.templates.index.sections.hero_01.settings.image = null;
    const { data: secondSaved } = await request("/studio/theme/draft", 200, {
      method: "PUT", body: { version: first.version, config: second }, cookie,
    });
    expect((await request(`${storePath}/atelier`, 200)).data).not.toContain("Segunda versión");
    const { data: secondPublished } = await request("/studio/theme/publish", 200, {
      method: "POST", body: { version: secondSaved.version }, cookie,
    });
    expect(secondPublished.history.map((item) => item.number)).toEqual([3, 2]);
    expect((await request(`${storePath}/atelier`, 200)).data).toContain("Segunda versión");
    await request(`${storePath}/media/${heroImage.id}`, 404);

    // Rollback publishes the old configuration again as a new immutable revision.
    const firstId = secondPublished.history.find((item) => item.number === 2).id;
    await request(`/studio/theme/revisions/${firstId}/restore`, 409, { method: "POST", body: { version: 0 }, cookie });
    await request(`/studio/theme/revisions/${randomUUID()}/restore`, 404, { method: "POST", body: { version: secondPublished.version }, cookie });
    await request(`/studio/theme/revisions/${firstId}/restore`, 404, { method: "POST", body: { version: 0 }, cookie: other.cookie });
    const { data: restored } = await request(`/studio/theme/revisions/${firstId}/restore`, 200, {
      method: "POST", body: { version: secondPublished.version }, cookie,
    });
    expect(restored.published).toMatchObject({ number: 4, restoredFromNumber: 2 });
    expect(restored.published.config).toEqual(withImage);
    expect(restored.history.map((item) => item.number)).toEqual([4, 3, 2]);
    expect((await request(`${storePath}/atelier`, 200)).data).toContain("Oferta &lt;hoy&gt; &amp; más");
    expect((await request(`${storePath}/media/${heroImage.id}`, 200)).data).toBe(webpFixture.toString());
    expect(restored.draft.config.templates.index.sections.hero_01.settings.title).toBe("Segunda versión");

    // The other store is untouched by all of the above.
    const { data: otherState } = await request("/studio/theme", 200, { cookie: other.cookie });
    expect(otherState).toMatchObject({ version: 0, published: null });
    expect(otherState.draft.config.templates.index.sections.hero_01.settings.title).toBe("Descubre nuestra colección");
    const otherLive = await request(`/store/${other.slug}/atelier`, 200);
    expect(otherLive.data).toContain(other.storeName);
    expect(otherLive.data).not.toContain("Oferta");
    expect((await request("/studio/theme/preview", 200, { cookie: other.cookie })).data).not.toContain("Oferta");

    // Product pages render from the same theme, per store.
    const productInput = { name: "Producto <de> prueba", description: "Descripción", sku: "THEME-1", priceCents: 25000, stock: 3 };
    const { data: product } = await request("/studio/products", 201, { method: "POST", body: productInput, cookie });
    const productPage = await request(`${storePath}/atelier/products/${product.id}`, 200);
    expect(productPage.data).toContain("Producto &lt;de&gt; prueba");
    expect(productPage.data).toContain("Comprar en la tienda");
    expect(productPage.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect((await request(`${storePath}/atelier`, 200)).data).toContain(`/api${storePath}/atelier/products/${product.id}`);
    await request(`/store/${other.slug}/atelier/products/${product.id}`, 404);
    await request(`${storePath}/atelier/products/${randomUUID()}`, 404);
    await request(`${storePath}/atelier/products/not-an-id`, 400);
    const productPreview = await request(`/studio/theme/preview?template=product&productId=${product.id}`, 200, editor());
    expect(productPreview.data).toContain("Producto &lt;de&gt; prueba");
    await request(`/studio/theme/preview?template=product&productId=${product.id}`, 404, { cookie: other.cookie });
    await request("/studio/theme/preview?template=checkout", 400, editor());
  } finally {
    await app.close();
  }
}, 60_000);
