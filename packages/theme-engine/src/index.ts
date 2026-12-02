import { createRenderer } from "./render.js";
import { loadTheme, resolveConfig, validateConfig, type ThemeConfig, type ValidationResult } from "./theme.js";

export type { ProductInput, RenderPageInput, RenderPageResult } from "./render.js";
export {
  SETTING_TYPES,
  parseSafeUrl,
  type SectionSchema,
  type SettingField,
  type SettingOption,
  type SettingsSchema,
  type SettingType,
  type SettingValue,
  type ValidationIssue,
} from "./schema.js";
export { MAX_SECTIONS_PER_TREE, type SectionInstance, type SectionTree, type ThemeConfig, type ValidationResult } from "./theme.js";

// The theme is read from disk once, when this module loads. Rendering never touches the file system.
const atelier = loadTheme(new URL("../../../themes/atelier/", import.meta.url));
const renderer = createRenderer(atelier);

export const ATELIER_THEME_ID = atelier.manifest.id;
export const ATELIER_THEME_VERSION = atelier.manifest.version;

export const renderAtelierPage = renderer.renderPage;

/** Strict validation of merchant input. Use before saving or publishing. */
export function validateThemeConfig(input: unknown): ValidationResult {
  return validateConfig(atelier, input);
}

/** Lenient normalization of stored data. Use before rendering or when reading revisions. */
export function resolveThemeConfig(input: unknown): ThemeConfig {
  return resolveConfig(atelier, input);
}

export function defaultThemeConfig(): ThemeConfig {
  return structuredClone(atelier.defaultConfig);
}

/** What the editor needs to build its tree and forms: manifest, schemas, and the default configuration. */
export function getThemeDescriptor() {
  return structuredClone({
    manifest: {
      id: atelier.manifest.id,
      name: atelier.manifest.name,
      version: atelier.manifest.version,
      templates: atelier.manifest.supportedTemplates,
      groups: Object.keys(atelier.defaultConfig.groups),
    },
    settings: atelier.settingsSchema,
    sections: atelier.sectionSchemas,
    defaults: atelier.defaultConfig,
  });
}
