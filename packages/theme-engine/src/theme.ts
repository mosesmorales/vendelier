import { readFileSync, readdirSync } from "node:fs";
import {
  normalizeSettings,
  parseFields,
  type SectionSchema,
  type SettingsContext,
  type SettingsSchema,
  type SettingValue,
  type ValidationIssue,
} from "./schema.js";

export interface ThemeManifest {
  id: string;
  name: string;
  version: string;
  engineVersion: string;
  defaultLocale: string;
  supportedTemplates: string[];
}

export interface SectionInstance {
  type: string;
  settings: Record<string, SettingValue>;
}

/** Sections of one page template or layout group, with an explicit, stable order. */
export interface SectionTree {
  sections: Record<string, SectionInstance>;
  order: string[];
}

/** Everything a merchant can edit. Plain JSON, safe to persist and diff. */
export interface ThemeConfig {
  settings: Record<string, SettingValue>;
  templates: Record<string, SectionTree>;
  groups: Record<string, SectionTree>;
}

export interface LoadedTheme {
  manifest: ThemeManifest;
  stylesheet: string;
  /** Liquid sources keyed by the name used with `{% render %}` (`product-card.liquid`, `section-hero.liquid`). */
  liquid: Record<string, string>;
  sectionSchemas: Record<string, SectionSchema>;
  settingsSchema: SettingsSchema;
  defaultConfig: ThemeConfig;
  locales: Record<string, Record<string, unknown>>;
}

export type ValidationResult =
  | { ok: true; config: ThemeConfig; mediaIds: string[] }
  | { ok: false; issues: ValidationIssue[] };

export const MAX_SECTIONS_PER_TREE = 20;
const SECTION_ID = /^[a-z][a-z0-9_-]{0,39}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(root: URL, path: string): unknown {
  return JSON.parse(readFileSync(new URL(path, root), "utf8"));
}

function readText(root: URL, path: string): string {
  return readFileSync(new URL(path, root), "utf8").replaceAll("\r\n", "\n");
}

function names(root: URL, directory: string, extension: string): string[] {
  return readdirSync(new URL(`${directory}/`, root))
    .filter((file) => file.endsWith(extension))
    .map((file) => file.slice(0, -extension.length))
    .sort();
}

/**
 * Reads the theme files once. Rendering never touches the file system: everything a page can use is in the
 * returned object. A malformed theme throws, because it is a code defect and not merchant input.
 */
export function loadTheme(root: URL): LoadedTheme {
  const manifest = readJson(root, "theme.json") as ThemeManifest;
  if (manifest.engineVersion !== "1") {
    throw new Error(`Unsupported theme engine version "${manifest.engineVersion}".`);
  }

  const liquid: Record<string, string> = {};
  const add = (key: string, source: string) => {
    if (Object.hasOwn(liquid, key)) throw new Error(`Duplicate theme template "${key}".`);
    liquid[key] = source;
  };
  for (const layout of names(root, "layout", ".liquid")) add(`${layout}.liquid`, readText(root, `layout/${layout}.liquid`));
  for (const snippet of names(root, "snippets", ".liquid")) add(`${snippet}.liquid`, readText(root, `snippets/${snippet}.liquid`));

  const sectionSchemas: Record<string, SectionSchema> = {};
  const sectionNames = names(root, "sections", ".liquid");
  const schemaNames = names(root, "sections", ".schema.json");
  if (sectionNames.join() !== schemaNames.join()) {
    throw new Error("Every section needs a .liquid file and a .schema.json file.");
  }
  for (const name of sectionNames) {
    add(`section-${name}.liquid`, readText(root, `sections/${name}.liquid`));
    const raw = readJson(root, `sections/${name}.schema.json`);
    if (!isRecord(raw) || typeof raw.name !== "string" || !Array.isArray(raw.enabledOn)) {
      throw new Error(`sections/${name}.schema.json: needs "name" and "enabledOn".`);
    }
    const section: SectionSchema = {
      name: raw.name,
      enabledOn: raw.enabledOn.map(String),
      settings: parseFields(raw.settings, `sections/${name}.schema.json`),
    };
    if (typeof raw.limit === "number") section.limit = raw.limit;
    sectionSchemas[name] = section;
  }

  const settingsRaw = readJson(root, "config/settings.schema.json") as { name: string; settings: unknown };
  const settingsSchema: SettingsSchema = {
    name: settingsRaw.name,
    settings: parseFields(settingsRaw.settings, "config/settings.schema.json"),
  };

  const locales: Record<string, Record<string, unknown>> = {};
  for (const locale of names(root, "locales", ".json")) {
    locales[locale] = readJson(root, `locales/${locale}.json`) as Record<string, unknown>;
  }
  if (!locales[manifest.defaultLocale]) {
    throw new Error("The default locale has no translation file.");
  }

  const theme: LoadedTheme = {
    manifest,
    stylesheet: readText(root, "assets/theme.css"),
    liquid,
    sectionSchemas,
    settingsSchema,
    defaultConfig: { settings: {}, templates: {}, groups: {} },
    locales,
  };

  // Default config: templates/*.json and layout/groups.json, validated strictly against the schemas.
  const sources: Record<string, unknown> = {};
  const issues: ValidationIssue[] = [];
  const context = (path: string): SettingsContext => ({ path, strict: true, issues, mediaIds: new Set() });
  const defaultSettings = readJson(root, "config/settings.defaults.json");
  theme.defaultConfig.settings = normalizeSettings(settingsSchema.settings, defaultSettings, context("settings"));
  for (const template of manifest.supportedTemplates) {
    sources[`templates.${template}`] = readJson(root, `templates/${template}.json`);
  }
  const groupSources = readJson(root, "layout/groups.json") as Record<string, unknown>;
  for (const [id, source] of Object.entries(groupSources)) sources[`groups.${id}`] = source;

  for (const [key, source] of Object.entries(sources)) {
    const [kind, id] = key.split(".") as ["templates" | "groups", string];
    theme.defaultConfig[kind][id] = normalizeTree(theme, id, source, { ...context(key) }, undefined);
  }
  if (issues.length > 0) {
    throw new Error(`Invalid default theme configuration: ${issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ")}`);
  }
  return theme;
}

function emptyTree(): SectionTree {
  return { sections: {}, order: [] };
}

function cloneTree(tree: SectionTree): SectionTree {
  return structuredClone(tree);
}

function normalizeTree(
  theme: LoadedTheme,
  target: string,
  input: unknown,
  context: SettingsContext,
  fallback: SectionTree | undefined,
): SectionTree {
  if (input === undefined) {
    return fallback ? cloneTree(fallback) : emptyTree();
  }
  if (!isRecord(input)) {
    if (context.strict) context.issues.push({ path: context.path, message: "Se esperaba un objeto con secciones y orden." });
    return fallback ? cloneTree(fallback) : emptyTree();
  }

  const sources = isRecord(input.sections) ? input.sections : {};
  if (input.sections !== undefined && !isRecord(input.sections) && context.strict) {
    context.issues.push({ path: `${context.path}.sections`, message: "Las secciones deben ser un objeto." });
  }
  if (!Array.isArray(input.order)) {
    if (context.strict) context.issues.push({ path: `${context.path}.order`, message: "El orden debe ser una lista de secciones." });
    return fallback ? cloneTree(fallback) : emptyTree();
  }

  const tree = emptyTree();
  const counts = new Map<string, number>();
  for (const id of input.order as unknown[]) {
    const path = `${context.path}.sections.${String(id)}`;
    const problem = (message: string) => {
      if (context.strict) context.issues.push({ path, message });
    };
    if (typeof id !== "string" || !SECTION_ID.test(id)) {
      problem("Identificador de sección no válido.");
      continue;
    }
    if (Object.hasOwn(tree.sections, id)) {
      problem("La sección aparece más de una vez en el orden.");
      continue;
    }
    if (tree.order.length >= MAX_SECTIONS_PER_TREE) {
      problem(`Máximo ${MAX_SECTIONS_PER_TREE} secciones.`);
      continue;
    }
    const source = Object.hasOwn(sources, id) ? sources[id] : undefined;
    if (!isRecord(source) || typeof source.type !== "string") {
      problem("La sección no existe o no tiene tipo.");
      continue;
    }
    const schema = Object.hasOwn(theme.sectionSchemas, source.type) ? theme.sectionSchemas[source.type] : undefined;
    if (!schema || !schema.enabledOn.includes(target)) {
      problem(`El tipo "${source.type}" no está disponible aquí.`);
      continue;
    }
    const used = counts.get(source.type) ?? 0;
    if (schema.limit !== undefined && used >= schema.limit) {
      problem(`Solo se permite ${schema.limit} sección "${schema.name}".`);
      continue;
    }
    counts.set(source.type, used + 1);
    tree.sections[id] = {
      type: source.type,
      settings: normalizeSettings(schema.settings, source.settings, { ...context, path: `${path}.settings` }),
    };
    tree.order.push(id);
  }
  return tree;
}

function normalizeConfig(theme: LoadedTheme, input: unknown, strict: boolean) {
  const issues: ValidationIssue[] = [];
  const mediaIds = new Set<string>();
  const base = { strict, issues, mediaIds };
  const source = isRecord(input) ? input : {};
  if (strict && input !== undefined && !isRecord(input)) {
    issues.push({ path: "config", message: "La configuración debe ser un objeto." });
  }

  const config: ThemeConfig = {
    settings: normalizeSettings(theme.settingsSchema.settings, source.settings, { ...base, path: "settings" }),
    templates: {},
    groups: {},
  };
  const kinds = [
    ["templates", theme.manifest.supportedTemplates],
    ["groups", Object.keys(theme.defaultConfig.groups)],
  ] as const;
  for (const [kind, ids] of kinds) {
    const trees = isRecord(source[kind]) ? source[kind] : {};
    if (strict && source[kind] !== undefined && !isRecord(source[kind])) {
      issues.push({ path: kind, message: "Se esperaba un objeto." });
    }
    if (strict) {
      for (const key of Object.keys(trees)) {
        if (!ids.includes(key)) issues.push({ path: `${kind}.${key}`, message: "Plantilla o grupo desconocido." });
      }
    }
    for (const id of ids) {
      const tree = Object.hasOwn(trees, id) ? trees[id] : undefined;
      config[kind][id] = normalizeTree(theme, id, tree, { ...base, path: `${kind}.${id}` }, theme.defaultConfig[kind][id]);
    }
  }
  return { config, issues, mediaIds: [...mediaIds] };
}

/** Strict validation for merchant input: every problem is reported and nothing is silently repaired. */
export function validateConfig(theme: LoadedTheme, input: unknown): ValidationResult {
  const { config, issues, mediaIds } = normalizeConfig(theme, input, true);
  return issues.length > 0 ? { ok: false, issues } : { ok: true, config, mediaIds };
}

/** Lenient normalization for already stored data: invalid parts fall back to defaults instead of failing a page. */
export function resolveConfig(theme: LoadedTheme, input: unknown): ThemeConfig {
  return normalizeConfig(theme, input, false).config;
}
