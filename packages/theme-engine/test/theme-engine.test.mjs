import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import {
  defaultThemeConfig,
  getThemeDescriptor,
  renderAtelierPage,
  resolveThemeConfig,
  validateThemeConfig,
} from "../dist/index.js";

const light = { background: "#F4F2ED", surface: "#FFFFFF", text: "#141414", accent: "#D6F36A" };
const dark = { background: "#111111", surface: "#242424", text: "#FFFFFF", accent: "#D6F36A" };
const mediaId = "0f0f0f0f-aaaa-4bbb-8ccc-123456789abc";

const products = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Tenis <b>Alto</b>",
    description: "Cuero & gamuza",
    sku: "TA-1",
    priceCents: 129900,
    available: true,
    imageUrl: "/api/store/demo/media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    url: "/api/store/demo/atelier/products/11111111-1111-4111-8111-111111111111",
    options: [{ name: "Talla", values: ["26", "27"] }],
    variants: [
      { id: "v1", title: "26", sku: "TA-1-26", priceCents: 129900, available: true },
      { id: "v2", title: "27", sku: "TA-1-27", priceCents: 139900, available: false },
    ],
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Gorra",
    description: "",
    sku: "G-1",
    priceCents: 40000,
    available: false,
    imageUrl: null,
    url: "/api/store/demo/atelier/products/22222222-2222-4222-8222-222222222222",
    options: [],
    variants: [],
  },
];

function page(overrides = {}) {
  return {
    template: "index",
    config: defaultThemeConfig(),
    shop: {
      name: "Demo <Shop> & Co",
      logoUrl: null,
      bannerUrl: null,
      catalogUrl: "/tiendas/demo",
      homeUrl: "/api/store/demo/atelier",
    },
    light,
    dark,
    products,
    mediaBase: "/api/store/demo/media",
    preview: false,
    ...overrides,
  };
}

test("the default configuration is valid and covers every template and group", () => {
  const defaults = defaultThemeConfig();
  const result = validateThemeConfig(defaults);
  assert.equal(result.ok, true);
  assert.deepEqual(result.config, defaults);
  assert.deepEqual(Object.keys(defaults.templates).sort(), ["index", "product"]);
  assert.deepEqual(Object.keys(defaults.groups).sort(), ["footer", "header"]);
});

test("every section ships a schema and both locales define the same keys", () => {
  const descriptor = getThemeDescriptor();
  const files = readdirSync(new URL("../../../themes/atelier/sections/", import.meta.url));
  assert.equal(files.filter((file) => file.endsWith(".liquid")).length, Object.keys(descriptor.sections).length);

  const keys = (name) => {
    const flat = [];
    const walk = (node, prefix) => {
      for (const [key, value] of Object.entries(node)) {
        typeof value === "string" ? flat.push(`${prefix}${key}`) : walk(value, `${prefix}${key}.`);
      }
    };
    walk(JSON.parse(readFileSync(new URL(`../../../themes/atelier/locales/${name}.json`, import.meta.url), "utf8")), "");
    return flat.sort();
  };
  assert.deepEqual(keys("en"), keys("es"));
});

test("renders the index template with escaped data and translated text", async () => {
  const { html, styleHash, failures } = await renderAtelierPage(page());
  assert.deepEqual(failures, []);
  assert.match(html, /Demo &lt;Shop&gt; &amp; Co/);
  assert.match(html, /Tenis &lt;b&gt;Alto&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>Alto/);
  assert.match(html, /Desde MXN\s1,299\.00/);
  assert.match(html, /MXN\s400\.00/);
  assert.match(html, /Disponible/);
  assert.match(html, /Agotado/);
  assert.match(html, /<html lang="es">/);
  assert.match(html, /href="\/api\/store\/demo\/atelier\/products\/1{8}-1{4}-4111-8111-1{12}"/);
  assert.equal(html.match(/<style>([\s\S]+?)<\/style>/)?.[1].length > 100, true);
  assert.ok(styleHash.length > 20);
  assert.doesNotMatch(html, /<script/i);
});

test("renders the product template and excludes the current product from related items", async () => {
  const { html, failures } = await renderAtelierPage(page({ template: "product", product: products[0] }));
  assert.deepEqual(failures, []);
  assert.match(html, /<h1[^>]*>Tenis &lt;b&gt;Alto&lt;\/b&gt;<\/h1>/);
  assert.match(html, /Gorra/);
  const related = html.slice(html.indexOf("También te puede gustar"));
  assert.doesNotMatch(related, /Tenis/);
  assert.match(html, /Comprar en la tienda/);
});

test("the preview hides storefront-only links", async () => {
  const live = (await renderAtelierPage(page())).html;
  const draft = (await renderAtelierPage(page({ preview: true }))).html;
  assert.match(live, /Ir a la tienda/);
  assert.doesNotMatch(draft, /Ir a la tienda/);
  assert.match(draft, /Borrador de Atelier/);
});

test("section order and settings change the output and the order is respected", async () => {
  const config = defaultThemeConfig();
  config.templates.index.order = ["featured_01", "hero_01"];
  config.templates.index.sections.hero_01.settings.title = "Nuevo título";
  config.templates.index.sections.hero_01.settings.image = mediaId;
  config.settings.headingFont = "serif";
  const checked = validateThemeConfig(config);
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.mediaIds, [mediaId]);

  const { html } = await renderAtelierPage(page({ config: checked.config }));
  assert.ok(html.indexOf("Tenis") < html.indexOf("Nuevo título"));
  assert.match(html, new RegExp(`src="/api/store/demo/media/${mediaId}"`));
  assert.match(html, /heading-font-serif/);
});

test("added sections render and removed sections disappear", async () => {
  const config = defaultThemeConfig();
  config.templates.index.sections.text_01 = { type: "rich-text", settings: { heading: "Quiénes somos", body: "Línea 1\nLínea 2", alignment: "center" } };
  config.templates.index.order = ["text_01", "featured_01"];
  const checked = validateThemeConfig(config);
  assert.equal(checked.ok, true);
  const { html } = await renderAtelierPage(page({ config: checked.config }));
  assert.match(html, /Quiénes somos/);
  assert.doesNotMatch(html, /Descubre nuestra colección/);
});

test("strict validation reports every kind of invalid input", () => {
  const cases = [
    ["unknown section type", (c) => { c.templates.index.sections.x_01 = { type: "nope", settings: {} }; c.templates.index.order.push("x_01"); }],
    ["section not enabled on the template", (c) => { c.templates.index.sections.m_01 = { type: "product-main", settings: {} }; c.templates.index.order.push("m_01"); }],
    ["order references a missing section", (c) => { c.templates.index.order.push("ghost"); }],
    ["duplicated order entry", (c) => { c.templates.index.order.push("hero_01"); }],
    ["invalid identifier", (c) => { c.templates.index.sections["__proto__"] = { type: "hero", settings: {} }; c.templates.index.order.push("__proto__"); }],
    ["javascript url", (c) => { c.templates.index.sections.hero_01.settings.buttonUrl = "javascript:alert(1)"; }],
    ["protocol-relative url", (c) => { c.templates.index.sections.hero_01.settings.buttonUrl = "//evil.example"; }],
    ["http url", (c) => { c.templates.index.sections.hero_01.settings.buttonUrl = "http://example.com"; }],
    ["range above max", (c) => { c.templates.index.sections.featured_01.settings.limit = 99; }],
    ["range with text", (c) => { c.templates.index.sections.featured_01.settings.limit = "9"; }],
    ["select outside options", (c) => { c.settings.cornerStyle = "pill"; }],
    ["checkbox with text", (c) => { c.templates.index.sections.featured_01.settings.showDescription = "yes"; }],
    ["text too long", (c) => { c.templates.index.sections.hero_01.settings.title = "x".repeat(121); }],
    ["control characters in text", (c) => { c.templates.index.sections.hero_01.settings.title = "a\u0000b"; }],
    ["line break in single-line text", (c) => { c.templates.index.sections.hero_01.settings.title = "a\nb"; }],
    ["image that is not an id", (c) => { c.templates.index.sections.hero_01.settings.image = "../../etc/passwd"; }],
    ["unknown setting", (c) => { c.templates.index.sections.hero_01.settings.onclick = "x"; }],
    ["unknown template", (c) => { c.templates.checkout = { sections: {}, order: [] }; }],
    ["too many instances of a limited section", (c) => { c.groups.header.sections.h2 = { type: "header", settings: {} }; c.groups.header.order.push("h2"); }],
    ["more than 20 sections", (c) => {
      for (let index = 0; index < 21; index += 1) {
        c.templates.index.sections[`t${index}`] = { type: "rich-text", settings: {} };
        c.templates.index.order.push(`t${index}`);
      }
    }],
  ];
  for (const [name, mutate] of cases) {
    const config = defaultThemeConfig();
    mutate(config);
    const result = validateThemeConfig(config);
    assert.equal(result.ok, false, name);
    assert.ok(result.issues.length > 0 && result.issues.every((issue) => issue.path && issue.message), name);
  }
  assert.equal(validateThemeConfig("nope").ok, false);
  assert.equal(validateThemeConfig(null).ok, false);
  assert.equal(validateThemeConfig(undefined).ok, true, "a missing config falls back to the defaults");
});

test("lenient resolution repairs damaged data without throwing", async () => {
  const damaged = {
    settings: { bodyFont: "comic-sans", extra: 1 },
    templates: {
      index: {
        order: ["hero_01", "ghost", "hero_01", 5],
        sections: { hero_01: { type: "hero", settings: { title: 7, buttonUrl: "javascript:alert(1)", image: "x" } } },
      },
      product: "garbage",
    },
    groups: null,
  };
  const config = resolveThemeConfig(damaged);
  assert.equal(config.settings.bodyFont, "system");
  assert.deepEqual(config.templates.index.order, ["hero_01"]);
  assert.equal(config.templates.index.sections.hero_01.settings.buttonUrl, "");
  assert.equal(config.templates.index.sections.hero_01.settings.image, null);
  assert.deepEqual(config.templates.product, defaultThemeConfig().templates.product);
  assert.deepEqual(config.groups, defaultThemeConfig().groups);

  const { html } = await renderAtelierPage(page({ config: damaged }));
  assert.match(html, /Demo &lt;Shop&gt;/);
  assert.deepEqual(resolveThemeConfig(undefined), defaultThemeConfig());
});

test("prototype keys are never read from stored data", () => {
  const config = resolveThemeConfig({ templates: { index: { order: ["constructor"], sections: {} } } });
  assert.deepEqual(config.templates.index.order, []);
});

test("rendering refuses unsafe palette values, links and unknown templates", async () => {
  await assert.rejects(renderAtelierPage(page({ light: { ...light, accent: "red;}body{display:none" } })), /Invalid theme colors/);
  await assert.rejects(renderAtelierPage(page({ shop: { ...page().shop, logoUrl: "https://evil.example/x.png" } })), /Invalid theme link/);
  await assert.rejects(renderAtelierPage(page({ template: "checkout" })), /Unsupported/);
  await assert.rejects(
    renderAtelierPage(page({ products: [{ ...products[0], url: "javascript:alert(1)" }] })),
    /Invalid theme URL/,
  );
});

test("the English locale is used when the page asks for it, with Spanish as fallback", async () => {
  const english = (await renderAtelierPage(page({ locale: "en" }))).html;
  assert.match(english, /Skip to content/);
  assert.match(english, /Sold out/);
  const unknown = (await renderAtelierPage(page({ locale: "fr" }))).html;
  assert.match(unknown, /Ir al contenido/);
});
