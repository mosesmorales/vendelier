/** Setting schemas and value validation for theme sections. Pure functions, no I/O. */

export type SettingValue = string | number | boolean | null;

export const SETTING_TYPES = ["text", "textarea", "url", "range", "select", "checkbox", "color", "image_picker"] as const;
export type SettingType = (typeof SETTING_TYPES)[number];

export interface SettingOption {
  value: string;
  label: string;
}

export interface SettingField {
  id: string;
  type: SettingType;
  label: string;
  info?: string;
  default?: SettingValue;
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  options?: SettingOption[];
}

export interface SectionSchema {
  name: string;
  /** Templates (`index`) or groups (`header`) where the section may be placed. */
  enabledOn: string[];
  /** Maximum number of instances of this section per template or group. */
  limit?: number;
  settings: SettingField[];
}

export interface SettingsSchema {
  name: string;
  settings: SettingField[];
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface SettingsContext {
  path: string;
  strict: boolean;
  issues: ValidationIssue[];
  mediaIds: Set<string>;
}

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const HEX_COLOR = /^#[\da-f]{6}$/i;
const FIELD_ID = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
const DEFAULT_TEXT_LENGTH = 200;
const DEFAULT_TEXTAREA_LENGTH = 2000;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
// eslint-disable-next-line no-control-regex
const LINE_BREAKS_AND_CONTROLS = /[\u0000-\u001f\u007f]/;
const RELATIVE_PATH = /^\/(?!\/)[A-Za-z0-9\-._~/%?=&#:+,@!]*$/;

/** Returns the URL when it is a same-site path or an https URL; otherwise `null`. */
export function parseSafeUrl(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 500 || LINE_BREAKS_AND_CONTROLS.test(trimmed)) {
    return null;
  }
  if (trimmed.startsWith("/")) {
    return RELATIVE_PATH.test(trimmed) && !trimmed.includes("/../") && !trimmed.endsWith("/..") ? trimmed : null;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates a schema file shipped with a theme. Throws: a malformed schema is a theme bug, not user input. */
export function parseFields(raw: unknown, source: string): SettingField[] {
  if (!Array.isArray(raw)) {
    throw new Error(`${source}: "settings" must be an array.`);
  }
  const seen = new Set<string>();
  return raw.map((entry: unknown, index) => {
    const where = `${source}.settings[${index}]`;
    if (!isRecord(entry)) throw new Error(`${where}: expected an object.`);
    const { id, type, label } = entry;
    if (typeof id !== "string" || !FIELD_ID.test(id)) throw new Error(`${where}: invalid id.`);
    if (seen.has(id)) throw new Error(`${where}: duplicate id "${id}".`);
    seen.add(id);
    if (typeof type !== "string" || !(SETTING_TYPES as readonly string[]).includes(type)) {
      throw new Error(`${where}: unsupported type "${String(type)}".`);
    }
    if (typeof label !== "string" || !label) throw new Error(`${where}: missing label.`);

    const field: SettingField = { id, type: type as SettingType, label };
    if (typeof entry.info === "string") field.info = entry.info;
    for (const key of ["min", "max", "step", "maxLength"] as const) {
      const value = entry[key];
      if (value === undefined) continue;
      if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${where}: "${key}" must be a number.`);
      field[key] = value;
    }
    if (type === "select") {
      if (!Array.isArray(entry.options) || entry.options.length === 0) throw new Error(`${where}: select needs options.`);
      field.options = (entry.options as unknown[]).map((option) => {
        if (typeof option === "string") return { value: option, label: option };
        if (isRecord(option) && typeof option.value === "string" && typeof option.label === "string") {
          return { value: option.value, label: option.label };
        }
        throw new Error(`${where}: invalid select option.`);
      });
    }
    if (type === "range" && (field.min === undefined || field.max === undefined || field.min > field.max)) {
      throw new Error(`${where}: range needs min <= max.`);
    }
    if (entry.default !== undefined) {
      field.default = entry.default as SettingValue;
    }

    // The declared default must itself be valid.
    const probe: SettingsContext = { path: where, strict: true, issues: [], mediaIds: new Set() };
    const value = normalizeValue(field, field.default, probe);
    if (probe.issues.length > 0) {
      throw new Error(`${where}: invalid default (${probe.issues[0]?.message}).`);
    }
    field.default = value;
    return field;
  });
}

function defaultValue(field: SettingField): SettingValue {
  if (field.default !== undefined) return field.default;
  switch (field.type) {
    case "range":
      return field.min ?? 0;
    case "select":
      return field.options?.[0]?.value ?? "";
    case "checkbox":
      return false;
    case "color":
      return "#000000";
    case "image_picker":
      return null;
    default:
      return "";
  }
}

function reject(context: SettingsContext, field: SettingField, message: string) {
  context.issues.push({ path: `${context.path}.${field.id}`, message });
}

/** Coerces one value. In lenient mode an invalid value falls back to the field default. */
export function normalizeValue(field: SettingField, input: unknown, context: SettingsContext): SettingValue {
  if (input === undefined) {
    return defaultValue(field);
  }
  const fallback = () => defaultValue(field);
  const fail = (message: string): SettingValue => {
    if (context.strict) {
      reject(context, field, message);
    }
    return fallback();
  };

  switch (field.type) {
    case "text":
    case "textarea": {
      if (typeof input !== "string") return fail("Debe ser texto.");
      const limit = field.maxLength ?? (field.type === "text" ? DEFAULT_TEXT_LENGTH : DEFAULT_TEXTAREA_LENGTH);
      const forbidden = field.type === "text" ? LINE_BREAKS_AND_CONTROLS : CONTROL_CHARACTERS;
      if (forbidden.test(input)) return fail("Contiene caracteres no permitidos.");
      const text = input.replaceAll("\r\n", "\n").trim();
      if (text.length > limit) {
        return context.strict ? fail(`Debe tener ${limit} caracteres o menos.`) : text.slice(0, limit);
      }
      return text;
    }
    case "url": {
      if (typeof input !== "string") return fail("Debe ser una URL.");
      if (input.trim() === "") return "";
      const url = parseSafeUrl(input);
      return url ?? fail("Usa una ruta del sitio (/ruta) o una URL https.");
    }
    case "range": {
      if (typeof input !== "number" || !Number.isFinite(input)) return fail("Debe ser un número.");
      const step = field.step ?? 1;
      const min = field.min ?? 0;
      const max = field.max ?? min;
      const snapped = min + Math.round((input - min) / step) * step;
      if (input < min || input > max) {
        return context.strict ? fail(`Debe estar entre ${min} y ${max}.`) : Math.min(max, Math.max(min, snapped));
      }
      return Math.min(max, snapped);
    }
    case "select": {
      const known = field.options?.some((option) => option.value === input);
      return typeof input === "string" && known ? input : fail("Elige una de las opciones disponibles.");
    }
    case "checkbox":
      return typeof input === "boolean" ? input : fail("Debe ser verdadero o falso.");
    case "color":
      return typeof input === "string" && HEX_COLOR.test(input) ? input.toLowerCase() : fail("Usa un color #RRGGBB.");
    case "image_picker": {
      if (input === null || input === "") return null;
      if (typeof input !== "string" || !UUID.test(input)) return fail("Elige una imagen de tu biblioteca.");
      const id = input.toLowerCase();
      context.mediaIds.add(id);
      return id;
    }
  }
}

/** Normalizes an object of settings against a field list. Unknown keys are reported (strict) or dropped. */
export function normalizeSettings(
  fields: readonly SettingField[],
  input: unknown,
  context: SettingsContext,
): Record<string, SettingValue> {
  const source = isRecord(input) ? input : {};
  if (input !== undefined && !isRecord(input) && context.strict) {
    context.issues.push({ path: context.path, message: "Los ajustes deben ser un objeto." });
  }
  if (context.strict) {
    const known = new Set(fields.map((field) => field.id));
    for (const key of Object.keys(source)) {
      if (!known.has(key)) {
        context.issues.push({ path: `${context.path}.${key}`, message: "Ajuste desconocido." });
      }
    }
  }
  const values: Record<string, SettingValue> = {};
  for (const field of fields) {
    values[field.id] = normalizeValue(field, source[field.id], context);
  }
  return values;
}
