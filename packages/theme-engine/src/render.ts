import { createHash } from "node:crypto";
import { Liquid } from "liquidjs";
import { parseSafeUrl, type SettingValue } from "./schema.js";
import { resolveConfig, type LoadedTheme, type SectionTree } from "./theme.js";

type Palette = Record<"background" | "surface" | "text" | "accent", string>;

export interface ProductInput {
  id: string;
  name: string;
  description: string;
  sku: string;
  priceCents: number;
  available: boolean;
  imageUrl: string | null;
  /** Same-site link to the product page of the surface being rendered (storefront or preview). */
  url: string;
  options: ReadonlyArray<{ name: string; values: readonly string[] }>;
  variants: ReadonlyArray<{ id: string; title: string; sku: string; priceCents: number; available: boolean }>;
}

export interface RenderPageInput {
  template: string;
  /** Stored configuration. It is normalized leniently, so an old or damaged value never breaks a page. */
  config: unknown;
  shop: {
    name: string;
    logoUrl: string | null;
    bannerUrl: string | null;
    /** Interactive catalogue and checkout. */
    catalogUrl: string;
    /** Home page of the surface being rendered. */
    homeUrl: string;
  };
  light: Palette;
  dark: Palette;
  /** Collection shown by the page (all products, at most 24). */
  products: readonly ProductInput[];
  /** Product of the `product` template. */
  product?: ProductInput;
  /** Base path of the tenant's media; `image_picker` settings are resolved against it. */
  mediaBase: string;
  /** Draft rendering inside the editor. */
  preview: boolean;
  locale?: string;
}

export interface RenderPageResult {
  html: string;
  styleHash: string;
  /** Sections that failed and were skipped. Messages contain no tenant data and are safe to log. */
  failures: Array<{ sectionId: string; type: string; message: string }>;
}

const MAX_COLLECTION = 24;
const IMAGE_PATH = /^\/[a-z0-9/_-]+$/i;
const MAX_ID_LENGTH = 64;

function localUrl(value: unknown): string {
  const text = String(value ?? "");
  if (!IMAGE_PATH.test(text) || text.startsWith("//")) {
    throw new Error("Invalid theme link.");
  }
  return text;
}

function relativeUrl(value: unknown): string {
  const text = String(value ?? "").trim();
  if (text === "") return "";
  const url = parseSafeUrl(text);
  if (url === null) throw new Error("Invalid theme URL.");
  return url;
}

function cssPalette(palette: Palette) {
  const { background, surface, text, accent } = palette;
  if (![background, surface, text, accent].every((color) => /^#[\da-f]{6}$/i.test(color))) {
    throw new Error("Invalid theme colors.");
  }
  return `--background:${background};--surface:${surface};--text:${text};--accent:${accent}`;
}

function lookup(source: Record<string, unknown> | undefined, key: string): string | undefined {
  let node: unknown = source;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null || !Object.hasOwn(node, part)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

export function createRenderer(theme: LoadedTheme) {
  const engine = new Liquid({
    templates: theme.liquid,
    cache: true,
    dynamicPartials: false,
    ownPropertyOnly: true,
    outputEscape: "escape",
    strictFilters: true,
    strictVariables: true,
    parseLimit: 100_000,
    renderLimit: 250,
    memoryLimit: 1_000_000,
  });

  const currency = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", currencyDisplay: "code" });
  engine.registerFilter("money", (cents: unknown) => {
    const amount = Number(cents);
    return Number.isFinite(amount) ? currency.format(amount / 100) : "";
  });
  engine.registerFilter("safe_url", relativeUrl);
  engine.registerFilter("image_url", localUrl);
  engine.registerFilter("product_url", relativeUrl);
  engine.registerFilter("t", function (this: { context: { getSync(path: string[]): unknown } }, key: unknown, ...args: unknown[]) {
    const locale = String(this.context.getSync(["request", "locale"]) ?? theme.manifest.defaultLocale);
    const path = String(key);
    const text =
      lookup(theme.locales[locale], path) ?? lookup(theme.locales[theme.manifest.defaultLocale], path) ?? path;
    // Named arguments (`t: name: value`) reach the filter as [name, value] pairs.
    const values = new Map<string, unknown>();
    for (const arg of args) {
      if (Array.isArray(arg) && typeof arg[0] === "string") values.set(arg[0], arg[1]);
    }
    return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values.get(name) ?? ""));
  });

  function productDto(product: ProductInput, currentId?: string) {
    const prices = product.variants.length > 0 ? product.variants.map((variant) => variant.priceCents) : [product.priceCents];
    const lowest = Math.min(...prices);
    return {
      id: product.id.slice(0, MAX_ID_LENGTH),
      name: product.name,
      description: product.description,
      sku: product.sku,
      price_cents: lowest,
      price_varies: Math.max(...prices) !== lowest,
      available: product.available,
      image_url: product.imageUrl && localUrl(product.imageUrl),
      url: relativeUrl(product.url),
      is_current: product.id === currentId,
      options: product.options.map((option) => ({ name: option.name, values: [...option.values] })),
      variants: product.variants.map((variant) => ({
        id: variant.id,
        title: variant.title,
        sku: variant.sku,
        price_cents: variant.priceCents,
        available: variant.available,
      })),
    };
  }

  async function renderTree(
    tree: SectionTree,
    base: Record<string, unknown>,
    failures: RenderPageResult["failures"],
    preview: boolean,
  ) {
    const html: string[] = [];
    for (const sectionId of tree.order) {
      const instance = tree.sections[sectionId];
      if (!instance) continue;
      try {
        html.push(
          // `base` travels as globals so snippets (`{% render %}` has an isolated scope) can read it too.
          await engine.renderFile(
            `section-${instance.type}.liquid`,
            { section: { id: sectionId, type: instance.type, settings: instance.settings } },
            { globals: base },
          ),
        );
      } catch (error) {
        const message = error instanceof Error ? (error.message.split("\n")[0] ?? "") : "";
        failures.push({ sectionId, type: instance.type, message });
        html.push(preview ? `<p class="caption">No se pudo mostrar esta sección.</p>` : "");
      }
    }
    return html.join("\n");
  }

  async function renderPage(input: RenderPageInput): Promise<RenderPageResult> {
    if (!theme.manifest.supportedTemplates.includes(input.template)) {
      throw new Error("Unsupported theme template.");
    }
    const config = resolveConfig(theme, input.config);
    const tree = config.templates[input.template];
    if (!tree) throw new Error("Missing template configuration.");

    const mediaUrl = (value: SettingValue) =>
      typeof value === "string" ? `${input.mediaBase}/${encodeURIComponent(value)}` : null;
    const resolveImages = (type: string, settings: Record<string, SettingValue>) => {
      const fields = theme.sectionSchemas[type]?.settings ?? [];
      const resolved: Record<string, SettingValue> = { ...settings };
      for (const field of fields) {
        if (field.type === "image_picker") resolved[field.id] = mediaUrl(settings[field.id] ?? null);
      }
      return resolved;
    };
    const withImages = (source: SectionTree): SectionTree => ({
      order: source.order,
      sections: Object.fromEntries(
        Object.entries(source.sections).map(([id, section]) => [
          id,
          { type: section.type, settings: resolveImages(section.type, section.settings) },
        ]),
      ),
    });

    const locale = input.locale ?? theme.manifest.defaultLocale;
    const collectionSource = input.products.slice(0, MAX_COLLECTION);
    const currentId = input.template === "product" ? input.product?.id : undefined;
    const styles = `:root{${cssPalette(input.light)}}@media(prefers-color-scheme:dark){:root{${cssPalette(input.dark)}}}\n${theme.stylesheet}`;
    const styleHash = createHash("sha256").update(styles).digest("base64");

    // Public contract: explicit, flat, serializable objects. Nothing here is a model or a service.
    const base = {
      shop: {
        name: input.shop.name,
        logo_url: input.shop.logoUrl && localUrl(input.shop.logoUrl),
        banner_url: input.shop.bannerUrl && localUrl(input.shop.bannerUrl),
        url: relativeUrl(input.shop.catalogUrl),
        currency: "MXN",
        locale,
      },
      settings: config.settings,
      routes: { root_url: relativeUrl(input.shop.homeUrl), catalog_url: relativeUrl(input.shop.catalogUrl) },
      request: { template: input.template, locale, design_mode: input.preview },
      collection: {
        handle: "all",
        title: input.shop.name,
        products_count: collectionSource.length,
        products: collectionSource.map((product) => productDto(product, currentId)),
      },
      product: input.product ? productDto(input.product, currentId) : null,
      cart: { item_count: 0, total_price_cents: 0, items: [] as unknown[] },
    };

    const failures: RenderPageResult["failures"] = [];
    const [header, body, footer] = [
      await renderTree(withImages(config.groups.header ?? { sections: {}, order: [] }), base, failures, input.preview),
      await renderTree(withImages(tree), base, failures, input.preview),
      await renderTree(withImages(config.groups.footer ?? { sections: {}, order: [] }), base, failures, input.preview),
    ];

    const title = input.template === "product" && input.product ? `${input.product.name} · ${input.shop.name}` : input.shop.name;
    const html = await engine.renderFile(
      "theme.liquid",
      {
        page_title: title,
        stylesheet: styles,
        content_for_header: header,
        content_for_layout: body,
        content_for_footer: footer,
      },
      { globals: base },
    );
    return { html, styleHash, failures };
  }

  return { renderPage };
}
