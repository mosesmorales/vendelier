/**
 * Store package format (`store.json`, schemaVersion 1).
 *
 * One file describes a whole demo store: identity and colours, Atelier theme config,
 * collections, catalogue (options/variants) and sample orders. The catalogue part
 * (`products` + `collections`) is also the payload of the Studio catalogue import, so
 * the API and the seed validate with the same code.
 *
 * Pure TypeScript with no runtime dependencies: import it from
 * `@vendelier/database/store-package` without pulling in Prisma.
 * Error messages are in Spanish because they are shown to merchants.
 */

export const STORE_PACKAGE_SCHEMA_VERSION = 1;

export const HANDLE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const HANDLE_MAX_LENGTH = 120;
export const STORE_SLUG_MAX_LENGTH = 63;
export const MAX_DATABASE_INT = 2_147_483_647;
/** File names inside the store's asset folder: no directories, no hidden files. */
export const ASSET_FILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(?:jpe?g|png|webp|avif|tiff?)$/i;

export const LIMITS = {
  products: 500,
  collections: 100,
  orders: 200,
  optionsPerProduct: 5,
  valuesPerOption: 30,
  variantsPerProduct: 100,
  productsPerCollection: 500,
  itemsPerOrder: 50,
} as const;

export type StoreOption = { name: string; values: string[] };

export type StoreVariant = {
  title: string;
  sku: string;
  priceCents: number;
  stock: number;
  /** One value per option name, e.g. `{ "Talla": "26 MX" }`. */
  selectedOptions: Record<string, string>;
};

export type StoreProduct = {
  sku: string;
  /** URL slug. Defaults to the slugified name when omitted. */
  handle: string;
  name: string;
  description: string;
  priceCents: number;
  /** Without variants, the stock to load. With variants it is always the sum of the variants. */
  stock: number;
  /** File name in the store's asset folder (VENDELIER_DEMO_ASSETS/<slug>/). Optional. */
  image: string | null;
  options: StoreOption[];
  variants: StoreVariant[];
};

export type StoreCollection = {
  handle: string;
  title: string;
  description: string;
  image: string | null;
  /** Product SKUs (product-level, not variant SKUs) in display order. */
  products: string[];
};

export type StoreOrderStatus = "pending" | "fulfilled";

export type StoreOrder = {
  /** Order number suffix: VD-<first 3 letters of the slug>-<suffix>. */
  suffix: string;
  status: StoreOrderStatus;
  daysAgo: number;
  customer: { name: string; email: string; address: string };
  /** Variant SKU, or product SKU for products without variants. */
  items: { sku: string; quantity: number }[];
};

export type StorePackage = {
  schemaVersion: typeof STORE_PACKAGE_SCHEMA_VERSION;
  store: {
    slug: string;
    name: string;
    tagline: string;
    ownerEmail: string;
    colors: { accent: string; surface: string };
  };
  assets: { logo: string | null; banner: string | null };
  theme: { id: "atelier"; version: string; config: Record<string, unknown> };
  collections: StoreCollection[];
  products: StoreProduct[];
  orders: StoreOrder[];
};

/** Payload of the Studio catalogue import: the catalogue part of a store package. */
export type CatalogPayload = Pick<StorePackage, "products" | "collections">;

export type ValidationIssue = { path: string; message: string };
export type ParseResult<T> = { ok: true; value: T; errors: [] } | { ok: false; value: null; errors: ValidationIssue[] };

/** Lowercase ASCII slug (accents removed), max 100 characters. Mirrors `vendelier_slugify` in SQL. */
export function slugify(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100)
    .replace(/-+$/g, "");
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

class Checker {
  readonly errors: ValidationIssue[] = [];

  fail(path: string, message: string) {
    if (this.errors.length < 200) this.errors.push({ path, message });
  }

  object(value: unknown, path: string, allowed: readonly string[]): Json | null {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      this.fail(path, "Debe ser un objeto.");
      return null;
    }
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) this.fail(join(path, key), "Campo desconocido.");
    }
    return value as Json;
  }

  array(value: unknown, path: string, max: number, min = 0): unknown[] {
    if (!Array.isArray(value)) {
      this.fail(path, "Debe ser una lista.");
      return [];
    }
    if (value.length < min) this.fail(path, `Debe tener al menos ${min} elemento(s).`);
    if (value.length > max) {
      this.fail(path, `Admite como máximo ${max} elementos.`);
      return value.slice(0, max);
    }
    return value;
  }

  text(value: unknown, path: string, max: number, options: { allowEmpty?: boolean; pattern?: RegExp; patternMessage?: string } = {}): string {
    if (typeof value !== "string") {
      this.fail(path, "Debe ser texto.");
      return "";
    }
    const trimmed = value.trim();
    if (!options.allowEmpty && trimmed === "") this.fail(path, "No puede estar vacío.");
    if (trimmed.length > max) this.fail(path, `Admite como máximo ${max} caracteres.`);
    if (options.pattern && trimmed !== "" && !options.pattern.test(trimmed)) {
      this.fail(path, options.patternMessage ?? "Formato no válido.");
    }
    return trimmed;
  }

  optionalText(value: unknown, path: string, max: number, fallback = ""): string {
    return value === undefined ? fallback : this.text(value, path, max, { allowEmpty: true });
  }

  integer(value: unknown, path: string, min: number, max = MAX_DATABASE_INT): number {
    if (typeof value !== "number" || !Number.isInteger(value)) {
      this.fail(path, "Debe ser un número entero.");
      return 0;
    }
    if (value < min || value > max) this.fail(path, `Debe estar entre ${min} y ${max}.`);
    return value;
  }

  asset(value: unknown, path: string): string | null {
    if (value === undefined || value === null) return null;
    return this.text(value, path, 124, {
      pattern: ASSET_FILE_PATTERN,
      patternMessage: "Debe ser un nombre de archivo de imagen (jpg, png, webp, avif o tiff) sin carpetas.",
    });
  }

  handle(value: unknown, path: string): string {
    return this.text(value, path, HANDLE_MAX_LENGTH, {
      pattern: HANDLE_PATTERN,
      patternMessage: "Usa minúsculas, números y guiones (por ejemplo, tenis-volta-runner).",
    });
  }
}

function join(path: string, key: string | number): string {
  if (typeof key === "number") return `${path}[${key}]`;
  return path ? `${path}.${key}` : key;
}

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SUFFIX = /^[A-Za-z0-9-]{1,20}$/;

function parseOptions(check: Checker, raw: unknown, path: string): StoreOption[] {
  if (raw === undefined) return [];
  const options: StoreOption[] = [];
  const names = new Set<string>();
  for (const [index, item] of check.array(raw, path, LIMITS.optionsPerProduct).entries()) {
    const at = join(path, index);
    const option = check.object(item, at, ["name", "values"]);
    if (!option) continue;
    const name = check.text(option.name, join(at, "name"), 60);
    if (names.has(name.toLowerCase())) check.fail(join(at, "name"), `La opción "${name}" está repetida.`);
    names.add(name.toLowerCase());
    const values: string[] = [];
    for (const [valueIndex, value] of check.array(option.values, join(at, "values"), LIMITS.valuesPerOption, 1).entries()) {
      const text = check.text(value, join(join(at, "values"), valueIndex), 60);
      if (values.includes(text)) check.fail(join(join(at, "values"), valueIndex), `El valor "${text}" está repetido.`);
      values.push(text);
    }
    options.push({ name, values });
  }
  return options;
}

function parseVariants(check: Checker, raw: unknown, path: string, options: StoreOption[]): StoreVariant[] {
  if (raw === undefined) return [];
  const variants: StoreVariant[] = [];
  const titles = new Set<string>();
  const combinations = new Set<string>();
  for (const [index, item] of check.array(raw, path, LIMITS.variantsPerProduct).entries()) {
    const at = join(path, index);
    const variant = check.object(item, at, ["title", "sku", "priceCents", "stock", "selectedOptions"]);
    if (!variant) continue;
    const title = check.text(variant.title, join(at, "title"), 120);
    if (titles.has(title)) check.fail(join(at, "title"), `El título "${title}" está repetido en este producto.`);
    titles.add(title);

    const selectedOptions: Record<string, string> = {};
    const selected = check.object(variant.selectedOptions, join(at, "selectedOptions"), options.map((option) => option.name));
    if (selected) {
      for (const option of options) {
        const value = selected[option.name];
        const valuePath = join(join(at, "selectedOptions"), option.name);
        if (value === undefined) {
          check.fail(valuePath, `Falta el valor de la opción "${option.name}".`);
        } else if (typeof value !== "string" || !option.values.includes(value)) {
          check.fail(valuePath, `Debe ser uno de: ${option.values.join(", ")}.`);
        } else {
          selectedOptions[option.name] = value;
        }
      }
      const combination = JSON.stringify(options.map((option) => selectedOptions[option.name] ?? ""));
      if (combinations.has(combination)) check.fail(join(at, "selectedOptions"), "Otra variante ya usa esta combinación de opciones.");
      combinations.add(combination);
    }

    variants.push({
      title,
      sku: check.text(variant.sku, join(at, "sku"), 80),
      priceCents: check.integer(variant.priceCents, join(at, "priceCents"), 0),
      stock: check.integer(variant.stock, join(at, "stock"), 0),
      selectedOptions,
    });
  }
  return variants;
}

function parseProducts(check: Checker, raw: unknown, path: string): StoreProduct[] {
  const products: StoreProduct[] = [];
  for (const [index, item] of check.array(raw, path, LIMITS.products, 1).entries()) {
    const at = join(path, index);
    const product = check.object(item, at, [
      "sku", "handle", "name", "description", "priceCents", "stock", "image", "options", "variants",
    ]);
    if (!product) continue;

    const name = check.text(product.name, join(at, "name"), 160);
    const handle = product.handle === undefined ? slugify(name) : check.handle(product.handle, join(at, "handle"));
    if (product.handle === undefined && handle === "") check.fail(join(at, "handle"), "No se pudo derivar del nombre: indícalo.");

    const options = parseOptions(check, product.options, join(at, "options"));
    const variants = parseVariants(check, product.variants, join(at, "variants"), options);
    if (options.length > 0 && variants.length === 0) check.fail(join(at, "variants"), "Un producto con opciones necesita al menos una variante.");
    if (options.length === 0 && variants.length > 0) check.fail(join(at, "options"), "Las variantes necesitan opciones declaradas.");

    let stock: number;
    if (variants.length > 0) {
      stock = variants.reduce((sum, variant) => sum + variant.stock, 0);
      if (product.stock !== undefined && product.stock !== stock) {
        check.fail(join(at, "stock"), `Con variantes, el stock es la suma de las variantes (${stock}); omite este campo.`);
      }
      if (stock > MAX_DATABASE_INT) check.fail(join(at, "variants"), "La suma del stock de las variantes es demasiado grande.");
    } else {
      stock = product.stock === undefined ? 0 : check.integer(product.stock, join(at, "stock"), 0);
    }

    products.push({
      sku: check.text(product.sku, join(at, "sku"), 80),
      handle,
      name,
      description: check.optionalText(product.description, join(at, "description"), 5000),
      priceCents: check.integer(product.priceCents, join(at, "priceCents"), 0),
      stock,
      image: check.asset(product.image, join(at, "image")),
      options,
      variants,
    });
  }

  // SKU únicos entre productos y variantes: el pedido y la importación los usan como clave.
  const skus = new Map<string, string>();
  const handles = new Map<string, string>();
  products.forEach((product, index) => {
    const at = join(path, index);
    const claim = (sku: string, skuPath: string) => {
      if (!sku) return;
      const key = sku.toLowerCase();
      const previous = skus.get(key);
      if (previous) check.fail(skuPath, `El SKU "${sku}" ya se usa en ${previous}.`);
      else skus.set(key, skuPath);
    };
    claim(product.sku, join(at, "sku"));
    product.variants.forEach((variant, variantIndex) => claim(variant.sku, join(join(join(at, "variants"), variantIndex), "sku")));
    if (product.handle) {
      const previous = handles.get(product.handle);
      if (previous) check.fail(join(at, "handle"), `El handle "${product.handle}" ya se usa en ${previous}.`);
      else handles.set(product.handle, join(at, "handle"));
    }
  });
  return products;
}

function parseCollections(check: Checker, raw: unknown, path: string, products: StoreProduct[]): StoreCollection[] {
  if (raw === undefined) return [];
  const productSkus = new Set(products.map((product) => product.sku));
  const collections: StoreCollection[] = [];
  const handles = new Set<string>();
  for (const [index, item] of check.array(raw, path, LIMITS.collections).entries()) {
    const at = join(path, index);
    const collection = check.object(item, at, ["handle", "title", "description", "image", "products"]);
    if (!collection) continue;
    const handle = check.handle(collection.handle, join(at, "handle"));
    if (handles.has(handle)) check.fail(join(at, "handle"), `La colección "${handle}" está repetida.`);
    handles.add(handle);

    const members: string[] = [];
    const list = collection.products === undefined ? [] : check.array(collection.products, join(at, "products"), LIMITS.productsPerCollection);
    for (const [memberIndex, sku] of list.entries()) {
      const memberPath = join(join(at, "products"), memberIndex);
      const text = check.text(sku, memberPath, 80);
      if (!text) continue;
      if (!productSkus.has(text)) check.fail(memberPath, `No hay un producto con SKU "${text}" (usa el SKU del producto, no el de una variante).`);
      else if (members.includes(text)) check.fail(memberPath, `El producto "${text}" está repetido en la colección.`);
      else members.push(text);
    }

    collections.push({
      handle,
      title: check.text(collection.title, join(at, "title"), 120),
      description: check.optionalText(collection.description, join(at, "description"), 2000),
      image: check.asset(collection.image, join(at, "image")),
      products: members,
    });
  }
  return collections;
}

function parseOrders(check: Checker, raw: unknown, path: string, products: StoreProduct[]): StoreOrder[] {
  if (raw === undefined) return [];
  // Vendible = variante, o producto sin variantes.
  const sellable = new Set<string>();
  const withVariants = new Set<string>();
  for (const product of products) {
    if (product.variants.length === 0) sellable.add(product.sku);
    else withVariants.add(product.sku);
    for (const variant of product.variants) sellable.add(variant.sku);
  }

  const orders: StoreOrder[] = [];
  const suffixes = new Set<string>();
  for (const [index, item] of check.array(raw, path, LIMITS.orders).entries()) {
    const at = join(path, index);
    const order = check.object(item, at, ["suffix", "status", "daysAgo", "customer", "items"]);
    if (!order) continue;
    const suffix = check.text(order.suffix, join(at, "suffix"), 20, { pattern: SUFFIX, patternMessage: "Usa letras, números o guiones (máx. 20)." });
    if (suffixes.has(suffix)) check.fail(join(at, "suffix"), `El pedido "${suffix}" está repetido.`);
    suffixes.add(suffix);

    if (order.status !== "pending" && order.status !== "fulfilled") check.fail(join(at, "status"), 'Debe ser "pending" o "fulfilled".');
    const customer = check.object(order.customer, join(at, "customer"), ["name", "email", "address"]);
    const items: StoreOrder["items"] = [];
    for (const [itemIndex, line] of check.array(order.items, join(at, "items"), LIMITS.itemsPerOrder, 1).entries()) {
      const linePath = join(join(at, "items"), itemIndex);
      const entry = check.object(line, linePath, ["sku", "quantity"]);
      if (!entry) continue;
      const sku = check.text(entry.sku, join(linePath, "sku"), 80);
      if (sku && withVariants.has(sku)) check.fail(join(linePath, "sku"), `"${sku}" tiene variantes: usa el SKU de una variante.`);
      else if (sku && !sellable.has(sku)) check.fail(join(linePath, "sku"), `No hay un producto o variante con SKU "${sku}".`);
      items.push({ sku, quantity: check.integer(entry.quantity, join(linePath, "quantity"), 1, 1000) });
    }

    orders.push({
      suffix,
      status: order.status === "fulfilled" ? "fulfilled" : "pending",
      daysAgo: check.integer(order.daysAgo, join(at, "daysAgo"), 0, 3650),
      customer: {
        name: customer ? check.text(customer.name, join(join(at, "customer"), "name"), 120) : "",
        email: customer ? check.text(customer.email, join(join(at, "customer"), "email"), 254, { pattern: EMAIL, patternMessage: "Correo no válido." }) : "",
        address: customer ? check.text(customer.address, join(join(at, "customer"), "address"), 300) : "",
      },
      items,
    });
  }
  return orders;
}

function result<T>(check: Checker, value: T): ParseResult<T> {
  return check.errors.length === 0 ? { ok: true, value, errors: [] } : { ok: false, value: null, errors: check.errors };
}

/** Validates and normalises a whole `store.json` (trimmed strings, defaults filled in). */
export function parseStorePackage(input: unknown): ParseResult<StorePackage> {
  const check = new Checker();
  const root = check.object(input, "", ["$schema", "schemaVersion", "store", "assets", "theme", "collections", "products", "orders"]);
  if (!root) return result(check, null as never);

  if (root.schemaVersion !== STORE_PACKAGE_SCHEMA_VERSION) {
    check.fail("schemaVersion", `Debe ser ${STORE_PACKAGE_SCHEMA_VERSION}.`);
  }

  const storeRaw = check.object(root.store, "store", ["slug", "name", "tagline", "ownerEmail", "colors"]);
  const colorsRaw = storeRaw ? check.object(storeRaw.colors, "store.colors", ["accent", "surface"]) : null;
  const color = (key: "accent" | "surface") =>
    colorsRaw ? check.text(colorsRaw[key], `store.colors.${key}`, 7, { pattern: HEX_COLOR, patternMessage: "Usa un color hexadecimal #RRGGBB." }) : "";
  const store: StorePackage["store"] = {
    slug: storeRaw
      ? check.text(storeRaw.slug, "store.slug", STORE_SLUG_MAX_LENGTH, { pattern: HANDLE_PATTERN, patternMessage: "Usa minúsculas, números y guiones." })
      : "",
    name: storeRaw ? check.text(storeRaw.name, "store.name", 80) : "",
    tagline: storeRaw ? check.optionalText(storeRaw.tagline, "store.tagline", 160) : "",
    ownerEmail: storeRaw ? check.text(storeRaw.ownerEmail, "store.ownerEmail", 254, { pattern: EMAIL, patternMessage: "Correo no válido." }) : "",
    colors: { accent: color("accent"), surface: color("surface") },
  };

  const assetsRaw = root.assets === undefined ? {} : check.object(root.assets, "assets", ["logo", "banner"]);
  const assets = { logo: check.asset(assetsRaw?.logo, "assets.logo"), banner: check.asset(assetsRaw?.banner, "assets.banner") };

  let theme: StorePackage["theme"] = { id: "atelier", version: "1.0.0", config: {} };
  if (root.theme !== undefined) {
    const themeRaw = check.object(root.theme, "theme", ["id", "version", "config"]);
    if (themeRaw) {
      if (themeRaw.id !== undefined && themeRaw.id !== "atelier") check.fail("theme.id", 'Solo existe el tema "atelier".');
      const version = themeRaw.version === undefined ? "1.0.0" : check.text(themeRaw.version, "theme.version", 20, { pattern: /^\d+\.\d+\.\d+$/, patternMessage: "Usa una versión semántica (1.0.0)." });
      const config = themeRaw.config === undefined ? {} : check.object(themeRaw.config, "theme.config", Object.keys(themeRaw.config ?? {}));
      theme = { id: "atelier", version, config: config ?? {} };
    }
  }

  const products = parseProducts(check, root.products, "products");
  const collections = parseCollections(check, root.collections, "collections", products);
  const orders = parseOrders(check, root.orders, "orders", products);

  return result(check, { schemaVersion: STORE_PACKAGE_SCHEMA_VERSION, store, assets, theme, collections, products, orders });
}

/**
 * Validates the catalogue import payload `{ products, collections? }` with the same rules
 * as `store.json`. Product images are file names and are only meaningful to the seed.
 */
export function parseCatalogPayload(input: unknown): ParseResult<CatalogPayload> {
  const check = new Checker();
  const root = check.object(input, "", ["$schema", "products", "collections"]);
  if (!root) return result(check, null as never);
  const products = parseProducts(check, root.products, "products");
  const collections = parseCollections(check, root.collections, "collections", products);
  return result(check, { products, collections });
}
