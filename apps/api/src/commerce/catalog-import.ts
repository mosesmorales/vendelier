/**
 * Catalog import: parsing (JSON or CSV), server-side validation and the create/update/skip plan.
 * Everything here is pure so it can be tested without PostgreSQL; the controller applies the plan.
 */

export const MAX_IMPORT_PRODUCTS = 1000;
export const MAX_IMPORT_CONTENT_BYTES = 1024 * 1024;
const MAX_INT = 2_147_483_647;
const HANDLE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface ImportError {
  row: number;
  field?: string;
  message: string;
}

export interface ImportOption {
  name: string;
  values: string[];
}

export interface ImportVariant {
  title: string;
  sku: string;
  priceCents: number;
  stock: number;
  selectedOptions: Record<string, string>;
}

export interface ImportProduct {
  /** 1-based: position in `products[]` (JSON) or the line where the product starts (CSV). */
  row: number;
  name: string;
  description: string;
  sku: string;
  priceCents: number;
  stock: number;
  handle?: string;
  collections?: string[];
  options: ImportOption[];
  variants: ImportVariant[];
}

export interface ParsedCatalog {
  products: ImportProduct[];
  errors: ImportError[];
}

class RowErrors {
  constructor(readonly row: number, readonly errors: ImportError[], private readonly prefix = "") {}

  add(field: string | undefined, message: string) {
    const path = field === undefined ? (this.prefix || undefined) : `${this.prefix}${field}`;
    this.errors.push({ row: this.row, ...(path ? { field: path } : {}), message });
  }

  nested(prefix: string) {
    return new RowErrors(this.row, this.errors, `${this.prefix}${prefix}`);
  }
}

// ---------------------------------------------------------------------------------------------- JSON

/** Accepts a store package (`{ products: [...] }`, other keys are ignored) or a bare array of products. */
export function parseJsonCatalog(content: string): ParsedCatalog {
  let data: unknown;
  try {
    data = JSON.parse(stripBom(content));
  } catch (error) {
    return { products: [], errors: [{ row: 0, message: `The file is not valid JSON: ${(error as Error).message}` }] };
  }
  const list = Array.isArray(data) ? data : isRecord(data) ? data.products : undefined;
  if (!Array.isArray(list)) {
    return { products: [], errors: [{ row: 0, field: "products", message: "Expected an array of products." }] };
  }
  const errors: ImportError[] = [];
  if (list.length > MAX_IMPORT_PRODUCTS) {
    errors.push({ row: 0, field: "products", message: `At most ${MAX_IMPORT_PRODUCTS} products per import.` });
    return { products: [], errors };
  }
  const products: ImportProduct[] = [];
  list.forEach((raw, index) => {
    const product = readJsonProduct(raw, new RowErrors(index + 1, errors));
    if (product) {
      products.push(product);
    }
  });
  return finish(products, errors);
}

const PRODUCT_KEYS = new Set([
  "name", "description", "sku", "priceCents", "stock", "handle", "collections", "options", "variants",
  // Accepted for compatibility with store packages; media is imported by the seed, not by this endpoint.
  "image", "images", "imageId",
]);
const VARIANT_KEYS = new Set(["title", "sku", "priceCents", "stock", "selectedOptions", "id"]);

function readJsonProduct(raw: unknown, errors: RowErrors): ImportProduct | null {
  if (!isRecord(raw)) {
    errors.add(undefined, "Each product must be an object.");
    return null;
  }
  const before = errors.errors.length;
  for (const key of Object.keys(raw)) {
    if (!PRODUCT_KEYS.has(key)) {
      errors.add(key, "Unknown field.");
    }
  }
  const options = readOptions(raw.options, errors);
  const variantsInput = raw.variants === undefined ? [] : raw.variants;
  const variants: ImportVariant[] = [];
  if (!Array.isArray(variantsInput)) {
    errors.add("variants", "Expected an array.");
  } else if (variantsInput.length > 100) {
    errors.add("variants", "At most 100 variants per product.");
  } else {
    variantsInput.forEach((variant, index) => {
      const at = errors.nested(`variants[${index}].`);
      if (!isRecord(variant)) {
        at.add(undefined, "Each variant must be an object.");
        return;
      }
      for (const key of Object.keys(variant)) {
        if (!VARIANT_KEYS.has(key)) {
          at.add(key, "Unknown field.");
        }
      }
      const selectedOptions = readSelection(variant.selectedOptions ?? {}, at);
      const sku = readText(variant.sku, at, "sku", { max: 80, required: true });
      const title = variant.title === undefined
        ? Object.values(selectedOptions).join(" / ") || sku
        : readText(variant.title, at, "title", { max: 120, required: true });
      variants.push({
        title,
        sku,
        priceCents: readInt(variant.priceCents, at, "priceCents"),
        stock: readInt(variant.stock, at, "stock"),
        selectedOptions,
      });
    });
  }
  const hasVariants = variants.length > 0;
  const product: ImportProduct = {
    row: errors.row,
    name: readText(raw.name, errors, "name", { max: 160, required: true }),
    description: raw.description === undefined ? "" : readText(raw.description, errors, "description", { max: 5000 }),
    sku: readText(raw.sku, errors, "sku", { max: 80, required: true }),
    // With variants, the product price is the lowest variant price unless given, and stock is their sum.
    priceCents: hasVariants && raw.priceCents === undefined
      ? Math.min(...variants.map((variant) => variant.priceCents))
      : readInt(raw.priceCents, errors, "priceCents"),
    stock: hasVariants ? 0 : readInt(raw.stock, errors, "stock"),
    options,
    variants,
  };
  if (raw.handle !== undefined) {
    product.handle = readHandle(raw.handle, errors, "handle");
  }
  if (raw.collections !== undefined) {
    product.collections = readHandles(raw.collections, errors, "collections");
  }
  return errors.errors.length === before ? product : null;
}

function readOptions(raw: unknown, errors: RowErrors): ImportOption[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    errors.add("options", "Expected an array.");
    return [];
  }
  if (raw.length > 5) {
    errors.add("options", "At most 5 options per product.");
    return [];
  }
  return raw.map((option, index) => {
    const at = errors.nested(`options[${index}].`);
    if (!isRecord(option)) {
      at.add(undefined, "Each option must be an object with name and values.");
      return { name: "", values: [] };
    }
    const name = readText(option.name, at, "name", { max: 60, required: true });
    const values = Array.isArray(option.values) ? option.values : null;
    if (!values || values.length === 0 || values.length > 30) {
      at.add("values", "Expected between 1 and 30 values.");
      return { name, values: [] };
    }
    return { name, values: values.map((value, valueIndex) => readText(value, at, `values[${valueIndex}]`, { max: 60, required: true })) };
  });
}

function readSelection(raw: unknown, errors: RowErrors): Record<string, string> {
  if (!isRecord(raw)) {
    errors.add("selectedOptions", "Expected an object of option name to value.");
    return {};
  }
  const selection: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value !== "string") {
      errors.add(`selectedOptions.${name}`, "Expected text.");
    } else {
      selection[name] = value.trim();
    }
  }
  return selection;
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

/**
 * One row per variant (or one row for a simple product). Rows sharing `handle` (or `sku` when there is no
 * handle) form one product; product columns come from the first row and must be empty or equal afterwards.
 * `price` is in pesos with up to two decimals. `collections` are handles separated by `|`.
 */
export function parseCsvCatalog(content: string): ParsedCatalog {
  const errors: ImportError[] = [];
  const records = readCsvRecords(stripBom(content), errors);
  if (errors.length > 0) {
    return { products: [], errors };
  }
  const [header, ...body] = records.filter((record) => record.cells.some((cell) => cell.trim() !== ""));
  if (!header) {
    return { products: [], errors: [{ row: 1, message: "The file is empty." }] };
  }
  const columns = header.cells.map((cell) => cell.trim().toLowerCase());
  columns.forEach((column, index) => {
    if (!(CSV_COLUMNS as readonly string[]).includes(column)) {
      errors.push({ row: header.line, field: column || `column ${index + 1}`, message: "Unknown column." });
    } else if (columns.indexOf(column) !== index) {
      errors.push({ row: header.line, field: column, message: "Duplicated column." });
    }
  });
  for (const required of ["name", "sku", "price", "stock"] as const) {
    if (!columns.includes(required)) {
      errors.push({ row: header.line, field: required, message: "Missing required column." });
    }
  }
  if (errors.length > 0) {
    return { products: [], errors };
  }

  const rows: CsvRow[] = body.map((record) => {
    const values: CsvRow["values"] = {};
    columns.forEach((column, index) => {
      values[column as CsvColumn] = (record.cells[index] ?? "").trim();
    });
    if (record.cells.length > columns.length) {
      errors.push({ row: record.line, message: `Expected ${columns.length} columns, found ${record.cells.length}.` });
    }
    return { line: record.line, values };
  });
  const groups = new Map<string, CsvRow[]>();
  for (const row of rows) {
    const key = row.values.handle ? `handle:${row.values.handle}` : `sku:${row.values.sku ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  if (groups.size > MAX_IMPORT_PRODUCTS) {
    return { products: [], errors: [{ row: 0, message: `At most ${MAX_IMPORT_PRODUCTS} products per import.` }] };
  }
  const products: ImportProduct[] = [];
  for (const group of groups.values()) {
    const product = readCsvProduct(group, errors);
    if (product) {
      products.push(product);
    }
  }
  return finish(products, errors);
}

function readCsvProduct(group: CsvRow[], errors: ImportError[]): ImportProduct | null {
  const [first] = group;
  const before = errors.length;
  const at = (row: CsvRow) => new RowErrors(row.line, errors);
  const firstErrors = at(first);

  for (const row of group.slice(1)) {
    for (const column of PRODUCT_COLUMNS) {
      const value = row.values[column];
      if (value && value !== first.values[column]) {
        at(row).add(column, `Differs from line ${first.line} of the same product; leave it empty.`);
      }
    }
  }

  const optionNames: string[] = [];
  for (const position of [1, 2, 3] as const) {
    const name = group.map((row) => row.values[`option${position}_name`]).find(Boolean);
    const used = group.some((row) => row.values[`option${position}_value`]);
    if (name) {
      optionNames.push(name);
    } else if (used) {
      firstErrors.add(`option${position}_name`, "An option value needs its option name.");
    }
    for (const row of group) {
      const rowName = row.values[`option${position}_name`];
      if (rowName && rowName !== name) {
        at(row).add(`option${position}_name`, `Differs from "${name}" on line ${first.line}.`);
      }
    }
  }

  if (optionNames.length === 0 && group.length > 1) {
    group.slice(1).forEach((row) => at(row).add(first.values.handle ? "handle" : "sku",
      `Repeats line ${first.line}; rows of the same product need option columns to tell variants apart.`));
    return null;
  }
  const isVariantProduct = optionNames.length > 0;
  const variants: ImportVariant[] = [];
  const optionValues = optionNames.map(() => [] as string[]);
  if (isVariantProduct) {
    for (const row of group) {
      const rowErrors = at(row);
      const selectedOptions: Record<string, string> = {};
      optionNames.forEach((name, index) => {
        const value = row.values[`option${index + 1}_value` as CsvColumn] ?? "";
        if (!value) {
          rowErrors.add(`option${index + 1}_value`, `A value for "${name}" is required.`);
          return;
        }
        selectedOptions[name] = value;
        if (!optionValues[index].includes(value)) {
          optionValues[index].push(value);
        }
      });
      const sku = readText(row.values.variant_sku ?? "", rowErrors, "variant_sku", { max: 80, required: true });
      variants.push({
        title: Object.values(selectedOptions).join(" / ") || sku,
        sku,
        priceCents: readPesos(row.values.price ?? "", rowErrors, "price"),
        stock: readInt(parseIntText(row.values.stock ?? ""), rowErrors, "stock"),
        selectedOptions,
      });
    }
  } else if (first.values.variant_sku) {
    firstErrors.add("variant_sku", "Only products with options have variant SKUs.");
  }

  const product: ImportProduct = {
    row: first.line,
    name: readText(first.values.name ?? "", firstErrors, "name", { max: 160, required: true }),
    description: readText(first.values.description ?? "", firstErrors, "description", { max: 5000 }),
    sku: readText(first.values.sku ?? "", firstErrors, "sku", { max: 80, required: true }),
    priceCents: isVariantProduct
      ? Math.min(...variants.map((variant) => variant.priceCents))
      : readPesos(first.values.price ?? "", firstErrors, "price"),
    stock: isVariantProduct ? 0 : readInt(parseIntText(first.values.stock ?? ""), firstErrors, "stock"),
    options: optionNames.map((name, index) => ({ name, values: optionValues[index] })),
    variants,
  };
  if (first.values.handle) {
    product.handle = readHandle(first.values.handle, firstErrors, "handle");
  }
  if (first.values.collections) {
    product.collections = readHandles(first.values.collections.split("|").map((value) => value.trim()), firstErrors, "collections");
  }
  return errors.length === before ? product : null;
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
    errors.push({ row: recordLine, message: "A quoted value is not closed." });
  }
  if (cell !== "" || cells.length > 0) {
    cells.push(cell);
    records.push({ line: recordLine, cells });
  }
  return records;
}

// ------------------------------------------------------------------------------------- shared checks

function finish(products: ImportProduct[], errors: ImportError[]): ParsedCatalog {
  const productSkus = new Map<string, number>();
  const variantSkus = new Map<string, number>();
  const handles = new Map<string, number>();
  for (const product of products) {
    const at = new RowErrors(product.row, errors);
    checkVariants(product, at);
    const seenProduct = productSkus.get(product.sku);
    if (seenProduct !== undefined) {
      at.add("sku", `Repeats the SKU of row ${seenProduct}.`);
    } else {
      productSkus.set(product.sku, product.row);
    }
    if (product.handle) {
      const seenHandle = handles.get(product.handle);
      if (seenHandle !== undefined) {
        at.add("handle", `Repeats the handle of row ${seenHandle}.`);
      } else {
        handles.set(product.handle, product.row);
      }
    }
    product.variants.forEach((variant, index) => {
      const seenVariant = variantSkus.get(variant.sku);
      if (seenVariant !== undefined) {
        at.add(`variants[${index}].sku`, `Repeats a variant SKU of row ${seenVariant}.`);
      } else {
        variantSkus.set(variant.sku, product.row);
      }
    });
    if (product.variants.length > 0) {
      const total = product.variants.reduce((sum, variant) => sum + variant.stock, 0);
      if (total > MAX_INT) {
        at.add("variants", "The total stock of the variants is too large.");
      }
      product.stock = Math.min(total, MAX_INT);
    }
  }
  return { products, errors: errors.sort((a, b) => a.row - b.row) };
}

/** Same rules as the Studio editor: one value per declared option and no repeated combinations. */
function checkVariants(product: ImportProduct, errors: RowErrors) {
  const allowed = new Map(product.options.map(({ name, values }) => [name, new Set(values)]));
  if (allowed.size !== product.options.length) {
    errors.add("options", "Option names must be unique.");
  }
  product.options.forEach(({ values }, index) => {
    if (new Set(values).size !== values.length) {
      errors.add(`options[${index}].values`, "Option values must be unique.");
    }
  });
  const titles = new Set<string>();
  const combinations = new Set<string>();
  product.variants.forEach((variant, index) => {
    const at = errors.nested(`variants[${index}].`);
    const names = Object.keys(variant.selectedOptions);
    if (names.length !== allowed.size || names.some((name) => !allowed.has(name))) {
      at.add("selectedOptions", "Must select exactly one value for each product option.");
    } else if (names.some((name) => !allowed.get(name)?.has(variant.selectedOptions[name]))) {
      at.add("selectedOptions", "Uses a value that is not listed in the product options.");
    }
    const combination = JSON.stringify(names.sort().map((name) => [name, variant.selectedOptions[name]]));
    if (combinations.has(combination)) {
      at.add("selectedOptions", "Two variants cannot share the same option values.");
    }
    combinations.add(combination);
    if (titles.has(variant.title)) {
      at.add("title", "Two variants cannot share the same title.");
    }
    titles.add(variant.title);
  });
}

function readText(value: unknown, errors: RowErrors, field: string, { max, required = false }: { max: number; required?: boolean }) {
  if (typeof value !== "string") {
    errors.add(field, "Expected text.");
    return "";
  }
  const text = value.trim();
  if (required && text === "") {
    errors.add(field, "Is required.");
  } else if (text.length > max) {
    errors.add(field, `At most ${max} characters.`);
  }
  return text;
}

function readInt(value: unknown, errors: RowErrors, field: string) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_INT) {
    errors.add(field, `Expected a whole number between 0 and ${MAX_INT}.`);
    return 0;
  }
  return value;
}

function parseIntText(text: string): number | string {
  return /^\d{1,10}$/.test(text) ? Number(text) : text;
}

/** "199.9", "199.90" or "1,299.00" (thousands separators are commas) → cents, never through floats. */
function readPesos(text: string, errors: RowErrors, field: string) {
  const match = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text.replace(/^\$/, ""));
  if (!match) {
    errors.add(field, "Expected an amount in pesos such as 199.90.");
    return 0;
  }
  const cents = Number(match[1].replaceAll(",", "")) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents > MAX_INT) {
    errors.add(field, "The amount is too large.");
    return 0;
  }
  return cents;
}

function readHandle(value: unknown, errors: RowErrors, field: string) {
  const handle = readText(value, errors, field, { max: 120, required: true });
  if (handle && !HANDLE_PATTERN.test(handle)) {
    errors.add(field, "Use lowercase letters, numbers and single hyphens (for example tenis-runner).");
  }
  return handle;
}

function readHandles(value: unknown, errors: RowErrors, field: string) {
  if (!Array.isArray(value) || value.length > 20) {
    errors.add(field, "Expected a list of at most 20 collection handles.");
    return [];
  }
  return [...new Set(value.map((handle, index) => readHandle(handle, errors, `${field}[${index}]`)))];
}

function stripBom(content: string) {
  return content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
  name: string;
  description: string;
  sku: string;
  priceCents: number;
  stock: number;
  options: { name: string; values: { value: string }[] }[];
  variants: ExistingVariant[];
}

export type ImportAction = "create" | "update" | "skip";

export interface PlannedProduct {
  product: ImportProduct;
  action: ImportAction;
  existing?: ExistingProduct;
  /** Existing variants (by id) that the import leaves out and therefore removes. */
  removedVariantIds: string[];
  optionsChanged: boolean;
}

/**
 * Decides create/update/skip per product, matched by product SKU. Variants are matched by SKU inside the product;
 * an existing variant missing from the file is removed. A variant SKU owned by another product is an error.
 */
export function planImport(products: ImportProduct[], existing: ExistingProduct[]) {
  const bySku = new Map(existing.map((product) => [product.sku, product]));
  const variantOwner = new Map(existing.flatMap((product) => product.variants.map((variant) => [variant.sku, product])));
  const errors: ImportError[] = [];
  const plan: PlannedProduct[] = products.map((product) => {
    const current = bySku.get(product.sku);
    product.variants.forEach((variant, index) => {
      const owner = variantOwner.get(variant.sku);
      if (owner && owner.sku !== product.sku) {
        errors.push({
          row: product.row,
          field: `variants[${index}].sku`,
          message: `The variant SKU ${variant.sku} already belongs to product ${owner.sku}.`,
        });
      }
    });
    if (!current) {
      return { product, action: "create", removedVariantIds: [], optionsChanged: true };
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
      current.priceCents !== product.priceCents || current.stock !== product.stock;
    const action: ImportAction = baseChanged || optionsChanged || variantsChanged ? "update" : "skip";
    return { product, action, existing: current, removedVariantIds, optionsChanged };
  });
  return { plan, errors };
}

function sameSelection(stored: unknown, selection: Record<string, string>) {
  if (!isRecord(stored)) {
    return Object.keys(selection).length === 0;
  }
  const names = Object.keys(stored);
  return names.length === Object.keys(selection).length && names.every((name) => stored[name] === selection[name]);
}
