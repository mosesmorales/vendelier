/**
 * Catalog import: reading JSON or CSV into the shared catalogue payload, validating it with the same rules as
 * `store.json` (`@vendelier/database/store-package`) and planning create/update/skip against the store.
 * Everything here is pure so it can be tested without PostgreSQL; the controller applies the plan.
 * Messages are in Spanish because Studio shows them to merchants as they are.
 */
import {
  type StoreCollection,
  type StoreProduct,
  HANDLE_PATTERN,
  LIMITS,
  MAX_DATABASE_INT,
  parseCatalogPayload,
} from "@vendelier/database/store-package";

export const MAX_IMPORT_CONTENT_BYTES = 1024 * 1024;

export interface ImportError {
  /** 1-based product position (JSON) or file line (CSV, header = 1). 0 = the whole file or a collection. */
  row: number;
  field?: string;
  message: string;
}

export interface ImportProduct extends StoreProduct {
  row: number;
  /** false when the file left the handle out: new products get one derived by the database, existing keep theirs. */
  handleProvided: boolean;
}

export interface ImportCollection {
  handle: string;
  /** null = keep the current title (or derive one from the handle for a new collection). */
  title: string | null;
  description: string | null;
  /** Product SKUs in display order. */
  products: string[];
  /** replace: the list is the whole collection (JSON). append: add the products to it (CSV). */
  mode: "replace" | "append";
}

export interface ImportCatalog {
  products: ImportProduct[];
  collections: ImportCollection[];
}

export interface ParsedCatalog {
  catalog: ImportCatalog | null;
  errors: ImportError[];
}

// ---------------------------------------------------------------------------------------------- JSON

/**
 * Accepts the import payload `{ products, collections? }`, a whole `store.json` (only its catalogue is used)
 * or a bare array of products. Product `image` file names are accepted but ignored: images are uploaded apart.
 */
export function parseJsonCatalog(content: string): ParsedCatalog {
  let data: unknown;
  try {
    data = JSON.parse(stripBom(content));
  } catch (error) {
    return failure([{ row: 0, message: `El archivo no es JSON válido: ${(error as Error).message}` }]);
  }
  let payload: unknown = data;
  if (Array.isArray(data)) {
    payload = { products: data };
  } else if (isRecord(data) && ("store" in data || "schemaVersion" in data)) {
    payload = { products: data.products, ...(data.collections === undefined ? {} : { collections: data.collections }) };
  }
  const rawProducts = isRecord(payload) && Array.isArray(payload.products) ? payload.products : [];
  const result = parseCatalogPayload(payload);
  if (!result.ok) {
    return failure(result.errors.map(({ path, message }) => jsonIssue(path, message)));
  }
  return {
    catalog: {
      products: result.value.products.map((product, index) => ({
        ...product,
        row: index + 1,
        handleProvided: isRecord(rawProducts[index]) && rawProducts[index].handle !== undefined,
      })),
      collections: result.value.collections.map((collection: StoreCollection) => ({
        handle: collection.handle,
        title: collection.title,
        description: collection.description,
        products: collection.products,
        mode: "replace",
      })),
    },
    errors: [],
  };
}

function jsonIssue(path: string, message: string): ImportError {
  const product = /^products\[(\d+)\](?:\.(.+))?$/.exec(path);
  if (product) {
    return { row: Number(product[1]) + 1, ...(product[2] ? { field: product[2] } : {}), message };
  }
  return { row: 0, ...(path ? { field: path } : {}), message };
}

// ----------------------------------------------------------------------------------------------- CSV

export const CSV_COLUMNS = [
  "handle", "name", "description", "sku", "price", "stock", "collections",
  "option1_name", "option1_value", "option2_name", "option2_value", "option3_name", "option3_value",
  "variant_sku",
] as const;
type CsvColumn = (typeof CSV_COLUMNS)[number];
type CsvRow = { line: number; values: Partial<Record<CsvColumn, string>> };

const PRODUCT_COLUMNS: CsvColumn[] = ["name", "description", "sku", "collections"];
/** Where a shared-validator field of a variant row lives in the CSV. */
const VARIANT_FIELD_COLUMNS: Record<string, CsvColumn> = { sku: "variant_sku", priceCents: "price", stock: "stock" };
const PRODUCT_FIELD_COLUMNS: Record<string, CsvColumn> = { priceCents: "price" };

interface CsvProductSource {
  line: number;
  variantLines: number[];
  handleProvided: boolean;
  collections: string[];
}

/**
 * One row per variant (or one row for a simple product). Rows sharing `handle` (or `sku` when there is no
 * handle) form one product; product columns come from the first row and must be empty or equal afterwards.
 * `price` is in pesos with up to two decimals. `collections` are handles separated by `|`, and the product is
 * added to them (missing collections are created; nothing is removed).
 */
export function parseCsvCatalog(content: string): ParsedCatalog {
  const errors: ImportError[] = [];
  const records = readCsvRecords(stripBom(content), errors);
  if (errors.length > 0) {
    return failure(errors);
  }
  const [header, ...body] = records.filter((record) => record.cells.some((cell) => cell.trim() !== ""));
  if (!header) {
    return failure([{ row: 1, message: "El archivo está vacío." }]);
  }
  const columns = header.cells.map((cell) => cell.trim().toLowerCase());
  columns.forEach((column, index) => {
    if (!(CSV_COLUMNS as readonly string[]).includes(column)) {
      errors.push({ row: header.line, field: column || `columna ${index + 1}`, message: "Columna desconocida." });
    } else if (columns.indexOf(column) !== index) {
      errors.push({ row: header.line, field: column, message: "Columna repetida." });
    }
  });
  for (const required of ["name", "sku", "price", "stock"] as const) {
    if (!columns.includes(required)) {
      errors.push({ row: header.line, field: required, message: "Falta esta columna obligatoria." });
    }
  }
  if (errors.length > 0) {
    return failure(errors);
  }

  const groups = new Map<string, CsvRow[]>();
  for (const record of body) {
    if (record.cells.length > columns.length) {
      errors.push({ row: record.line, message: `Se esperaban ${columns.length} columnas y hay ${record.cells.length}.` });
    }
    const values: CsvRow["values"] = {};
    columns.forEach((column, index) => {
      values[column as CsvColumn] = (record.cells[index] ?? "").trim();
    });
    const key = values.handle ? `handle:${values.handle}` : `sku:${values.sku ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), { line: record.line, values }]);
  }
  if (groups.size > LIMITS.products) {
    return failure([{ row: 0, message: `Admite como máximo ${LIMITS.products} productos por importación.` }]);
  }

  const rawProducts: Record<string, unknown>[] = [];
  const sources: CsvProductSource[] = [];
  for (const group of groups.values()) {
    const read = readCsvProduct(group, errors);
    if (read) {
      rawProducts.push(read.product);
      sources.push(read.source);
    }
  }
  if (errors.length > 0) {
    return failure(errors);
  }

  const result = parseCatalogPayload({ products: rawProducts });
  if (!result.ok) {
    return failure(result.errors.map(({ path, message }) => csvIssue(path, message, sources)));
  }

  const memberships = new Map<string, string[]>();
  const products = result.value.products.map((product, index) => {
    for (const handle of sources[index].collections) {
      memberships.set(handle, [...(memberships.get(handle) ?? []), product.sku]);
    }
    return { ...product, row: sources[index].line, handleProvided: sources[index].handleProvided };
  });
  return {
    catalog: {
      products,
      collections: [...memberships].map(([handle, skus]) => ({
        handle, title: null, description: null, products: skus, mode: "append" as const,
      })),
    },
    errors: [],
  };
}

function csvIssue(path: string, message: string, sources: CsvProductSource[]): ImportError {
  const match = /^products\[(\d+)\](?:\.variants\[(\d+)\])?(?:\.(.+))?$/.exec(path);
  const source = match ? sources[Number(match[1])] : undefined;
  if (!match || !source) {
    return { row: 0, ...(path ? { field: path } : {}), message };
  }
  const [, , variant, rest] = match;
  if (variant !== undefined) {
    const field = rest?.startsWith("selectedOptions") ? "option_value" : VARIANT_FIELD_COLUMNS[rest ?? ""] ?? rest;
    return { row: source.variantLines[Number(variant)] ?? source.line, ...(field ? { field } : {}), message };
  }
  const field = rest === undefined ? undefined : PRODUCT_FIELD_COLUMNS[rest] ?? rest;
  return { row: source.line, ...(field ? { field } : {}), message };
}

function readCsvProduct(group: CsvRow[], errors: ImportError[]) {
  const [first] = group;
  const before = errors.length;
  const fail = (row: CsvRow, field: string, message: string) => errors.push({ row: row.line, field, message });

  for (const row of group.slice(1)) {
    for (const column of PRODUCT_COLUMNS) {
      const value = row.values[column];
      if (value && value !== first.values[column]) {
        fail(row, column, `No coincide con la línea ${first.line} del mismo producto; déjalo vacío.`);
      }
    }
  }

  const optionNames: string[] = [];
  for (const position of [1, 2, 3] as const) {
    const nameColumn = `option${position}_name` as const;
    const name = group.map((row) => row.values[nameColumn]).find(Boolean);
    if (name) {
      optionNames.push(name);
    } else if (group.some((row) => row.values[`option${position}_value`])) {
      fail(first, nameColumn, "Un valor de opción necesita el nombre de la opción.");
    }
    for (const row of group) {
      const rowName = row.values[nameColumn];
      if (rowName && rowName !== name) {
        fail(row, nameColumn, `No coincide con "${name}" de la línea ${first.line}.`);
      }
    }
  }
  if (optionNames.length === 0 && group.length > 1) {
    for (const row of group.slice(1)) {
      fail(row, first.values.handle ? "handle" : "sku",
        `Repite la línea ${first.line}; las filas de un mismo producto necesitan columnas de opción para distinguir variantes.`);
    }
    return null;
  }

  const product: Record<string, unknown> = {
    sku: first.values.sku ?? "",
    name: first.values.name ?? "",
    description: first.values.description ?? "",
  };
  if (first.values.handle) {
    product.handle = first.values.handle;
  }
  const variantLines: number[] = [];
  if (optionNames.length > 0) {
    const values = optionNames.map(() => [] as string[]);
    const variants = group.map((row) => {
      const selectedOptions: Record<string, string> = {};
      optionNames.forEach((name, index) => {
        const value = row.values[`option${index + 1}_value` as CsvColumn] ?? "";
        if (!value) {
          fail(row, `option${index + 1}_value`, `Falta el valor de "${name}".`);
          return;
        }
        selectedOptions[name] = value;
        if (!values[index].includes(value)) {
          values[index].push(value);
        }
      });
      variantLines.push(row.line);
      return {
        title: Object.values(selectedOptions).join(" / "),
        sku: row.values.variant_sku ?? "",
        priceCents: readPesos(row, errors),
        stock: readCount(row, errors),
        selectedOptions,
      };
    });
    product.options = optionNames.map((name, index) => ({ name, values: values[index] }));
    product.variants = variants;
    product.priceCents = Math.min(...variants.map((variant) => variant.priceCents));
  } else {
    if (first.values.variant_sku) {
      fail(first, "variant_sku", "Solo los productos con opciones tienen SKU de variante.");
    }
    product.priceCents = readPesos(first, errors);
    product.stock = readCount(first, errors);
  }

  const collections = (first.values.collections ?? "").split("|").map((handle) => handle.trim()).filter(Boolean);
  for (const handle of collections) {
    if (handle.length > 120 || !HANDLE_PATTERN.test(handle)) {
      fail(first, "collections", `"${handle}" no es un handle válido: usa minúsculas, números y guiones.`);
    }
  }
  if (collections.length > 20) {
    fail(first, "collections", "Admite como máximo 20 colecciones por producto.");
  }
  if (errors.length > before) {
    return null;
  }
  return {
    product,
    source: { line: first.line, variantLines, handleProvided: Boolean(first.values.handle), collections: [...new Set(collections)] },
  };
}

interface CsvRecord {
  line: number;
  cells: string[];
}

/** RFC 4180: comma separated, double quotes escape commas, quotes ("") and line breaks. */
export function readCsvRecords(content: string, errors: ImportError[]): CsvRecord[] {
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  for (let index = 0; index < content.length; index += 1) {
    const char = content[index];
    if (quoted) {
      if (char === "\"") {
        if (content[index + 1] === "\"") {
          cell += "\"";
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        if (char === "\n") {
          line += 1;
        }
        cell += char;
      }
      continue;
    }
    if (char === "\"" && cell === "") {
      quoted = true;
    } else if (char === ",") {
      cells.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && content[index + 1] === "\n") {
        index += 1;
      }
      cells.push(cell);
      records.push({ line: recordLine, cells });
      cells = [];
      cell = "";
      line += 1;
      recordLine = line;
    } else {
      cell += char;
    }
  }
  if (quoted) {
    errors.push({ row: recordLine, message: "Un valor entre comillas no está cerrado." });
  }
  if (cell !== "" || cells.length > 0) {
    cells.push(cell);
    records.push({ line: recordLine, cells });
  }
  return records;
}

/** "199.9", "199.90", "$1,299.00" (commas separate thousands) → cents, without going through floats. */
function readPesos(row: CsvRow, errors: ImportError[]) {
  const text = (row.values.price ?? "").replace(/^\$/, "");
  const match = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text);
  const cents = match ? Number(match[1].replaceAll(",", "")) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : NaN;
  if (!match || !Number.isSafeInteger(cents) || cents > MAX_DATABASE_INT) {
    errors.push({ row: row.line, field: "price", message: "Escribe un importe en pesos, por ejemplo 199.90." });
    return 0;
  }
  return cents;
}

function readCount(row: CsvRow, errors: ImportError[]) {
  const text = row.values.stock ?? "";
  const value = /^\d{1,10}$/.test(text) ? Number(text) : NaN;
  if (!(value <= MAX_DATABASE_INT)) {
    errors.push({ row: row.line, field: "stock", message: `Debe ser un número entero entre 0 y ${MAX_DATABASE_INT}.` });
    return 0;
  }
  return value;
}

function failure(errors: ImportError[]): ParsedCatalog {
  return { catalog: null, errors: [...errors].sort((a, b) => a.row - b.row) };
}

function stripBom(content: string) {
  return content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** "ropa-de-verano" → "Ropa de verano", the title of a collection that a CSV creates. */
export function titleFromHandle(handle: string) {
  const words = handle.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// ------------------------------------------------------------------------------------------- planning

export interface ExistingVariant {
  id: string;
  title: string;
  sku: string;
  priceCents: number;
  stock: number;
  selectedOptions: unknown;
}

export interface ExistingProduct {
  id: string;
  handle: string;
  name: string;
  description: string;
  sku: string;
  priceCents: number;
  stock: number;
  options: { name: string; values: { value: string }[] }[];
  variants: ExistingVariant[];
}

export interface ExistingCollection {
  id: string;
  handle: string;
  title: string;
  description: string;
  position: number;
  /** Product SKUs in display order. */
  products: string[];
}

export type ImportAction = "create" | "update" | "skip";

export interface PlannedProduct {
  product: ImportProduct;
  action: ImportAction;
  existing?: ExistingProduct;
  /** Existing variants (by id) that the file leaves out and therefore removes. */
  removedVariantIds: string[];
  optionsChanged: boolean;
  /** The handle to write, or null to leave it alone (a new product without handle gets one from the database). */
  handle: string | null;
}

export interface PlannedCollection {
  collection: ImportCollection;
  action: ImportAction;
  existing?: ExistingCollection;
  title: string;
  description: string;
  /** The final ordered member list (SKUs). */
  members: string[];
}

/**
 * Decides create/update/skip per product (matched by product SKU) and per collection (matched by handle).
 * Variants are matched by SKU inside their product; an existing variant missing from the file is removed.
 */
export function planImport(catalog: ImportCatalog, existing: ExistingProduct[], existingCollections: ExistingCollection[]) {
  const bySku = new Map(existing.map((product) => [product.sku, product]));
  const byHandle = new Map(existing.map((product) => [product.handle, product]));
  const variantOwner = new Map(existing.flatMap((product) => product.variants.map((variant) => [variant.sku, product])));
  const errors: ImportError[] = [];

  const products: PlannedProduct[] = catalog.products.map((product) => {
    const current = bySku.get(product.sku);
    const owner = variantOwner.get(product.sku);
    if (owner) {
      errors.push({ row: product.row, field: "sku", message: `El SKU "${product.sku}" ya es una variante del producto ${owner.sku}.` });
    }
    product.variants.forEach((variant, index) => {
      const variantOwnerProduct = variantOwner.get(variant.sku);
      if (variantOwnerProduct && variantOwnerProduct.sku !== product.sku) {
        errors.push({ row: product.row, field: `variants[${index}].sku`, message: `El SKU "${variant.sku}" ya es una variante del producto ${variantOwnerProduct.sku}.` });
      } else if (bySku.has(variant.sku)) {
        errors.push({ row: product.row, field: `variants[${index}].sku`, message: `El SKU "${variant.sku}" ya es el de otro producto.` });
      }
    });
    const handle = product.handleProvided && product.handle !== current?.handle ? product.handle : null;
    const handleOwner = handle ? byHandle.get(handle) : undefined;
    if (handleOwner && handleOwner.sku !== product.sku) {
      errors.push({ row: product.row, field: "handle", message: `El handle "${handle}" ya lo usa el producto ${handleOwner.sku}.` });
    }
    if (!current) {
      return { product, action: "create", removedVariantIds: [], optionsChanged: true, handle };
    }
    const kept = new Set(product.variants.map((variant) => variant.sku));
    const removedVariantIds = current.variants.filter((variant) => !kept.has(variant.sku)).map((variant) => variant.id);
    const optionsChanged = JSON.stringify(current.options.map(({ name, values }) => [name, values.map(({ value }) => value)])) !==
      JSON.stringify(product.options.map(({ name, values }) => [name, values]));
    const currentVariants = new Map(current.variants.map((variant) => [variant.sku, variant]));
    const variantsChanged = removedVariantIds.length > 0 || product.variants.some((variant) => {
      const before = currentVariants.get(variant.sku);
      return !before || before.title !== variant.title || before.priceCents !== variant.priceCents ||
        before.stock !== variant.stock || !sameSelection(before.selectedOptions, variant.selectedOptions);
    });
    const baseChanged = current.name !== product.name || current.description !== product.description ||
      current.priceCents !== product.priceCents || current.stock !== product.stock || handle !== null;
    const action: ImportAction = baseChanged || optionsChanged || variantsChanged ? "update" : "skip";
    return { product, action, existing: current, removedVariantIds, optionsChanged, handle };
  });

  const collectionsByHandle = new Map(existingCollections.map((collection) => [collection.handle, collection]));
  const collections: PlannedCollection[] = catalog.collections.map((collection) => {
    const current = collectionsByHandle.get(collection.handle);
    const title = collection.title ?? current?.title ?? titleFromHandle(collection.handle);
    const description = collection.description ?? current?.description ?? "";
    const members = collection.mode === "replace"
      ? collection.products
      : [...(current?.products ?? []), ...collection.products.filter((sku) => !current?.products.includes(sku))];
    if (members.length > LIMITS.productsPerCollection) {
      errors.push({ row: 0, field: `collections.${collection.handle}`, message: `Una colección admite como máximo ${LIMITS.productsPerCollection} productos.` });
    }
    if (!current) {
      return { collection, action: "create", title, description, members };
    }
    const changed = current.title !== title || current.description !== description ||
      JSON.stringify(current.products) !== JSON.stringify(members);
    return { collection, action: changed ? "update" : "skip", existing: current, title, description, members };
  });
  if (existingCollections.length + collections.filter(({ action }) => action === "create").length > LIMITS.collections) {
    errors.push({ row: 0, field: "collections", message: `Una tienda admite como máximo ${LIMITS.collections} colecciones.` });
  }
  return { products, collections, errors };
}

function sameSelection(stored: unknown, selection: Record<string, string>) {
  if (!isRecord(stored)) {
    return Object.keys(selection).length === 0;
  }
  const names = Object.keys(stored);
  return names.length === Object.keys(selection).length && names.every((name) => stored[name] === selection[name]);
}
