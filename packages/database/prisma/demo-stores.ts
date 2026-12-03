import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStorePackage, type StorePackage, type ValidationIssue } from "../src/store-package.js";

/*
 * Paquetes de tienda demo: packages/database/demo-stores/<slug>/store.json.
 * Las fotos reales viven FUERA del repositorio (VENDELIER_DEMO_ASSETS/<slug>/), con su
 * credits.json; si faltan, el seed genera ilustraciones sintéticas.
 */

export const DEMO_PASSWORD = "VendelierDemo2026!";

/** Cuentas de equipo para probar RBAC: `<localPart>@<dominio del propietario>`, misma contraseña de demostración. */
export const STAFF_ROLES = [
  { localPart: "admin", role: "ADMIN" },
  { localPart: "catalogo", role: "CATALOG" },
  { localPart: "pedidos", role: "ORDERS" },
  { localPart: "analista", role: "ANALYST" },
] as const;

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
export const DEMO_STORES_DIR = fileURLToPath(new URL("../demo-stores/", import.meta.url));

/** Lee JSON tolerando el BOM que agregan algunos editores de Windows. */
function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
}

export type LoadedStore = { slug: string; file: string; data: StorePackage };
export class StorePackageError extends Error {
  constructor(
    readonly file: string,
    readonly issues: ValidationIssue[],
  ) {
    super(`${file} no es válido:\n${issues.map((issue) => `  - ${issue.path || "(raíz)"}: ${issue.message}`).join("\n")}`);
  }
}

/** Slugs con paquete (carpetas con store.json), en orden alfabético. */
export function listStoreSlugs(): string[] {
  return readdirSync(DEMO_STORES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(DEMO_STORES_DIR, entry.name, "store.json")))
    .map((entry) => entry.name)
    .sort();
}

export function loadStorePackage(slug: string): LoadedStore {
  const file = join(DEMO_STORES_DIR, slug, "store.json");
  if (!existsSync(file)) {
    throw new Error(`No existe el paquete ${slug} (${file}). Disponibles: ${listStoreSlugs().join(", ") || "ninguno"}.`);
  }
  let raw: unknown;
  try {
    raw = readJson(file);
  } catch (error) {
    throw new StorePackageError(file, [{ path: "", message: `JSON inválido: ${(error as Error).message}` }]);
  }
  const parsed = parseStorePackage(raw);
  if (!parsed.ok) throw new StorePackageError(file, parsed.errors);
  if (parsed.value.store.slug !== slug) {
    throw new StorePackageError(file, [{ path: "store.slug", message: `Debe coincidir con el nombre de la carpeta (${slug}).` }]);
  }
  return { slug, file, data: parsed.value };
}

// ---------------------------------------------------------------------------
// Fotos externas
// ---------------------------------------------------------------------------

const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".avif", ".tif", ".tiff"];

/**
 * Carpeta raíz de fotos: VENDELIER_DEMO_ASSETS (absoluta o relativa a la raíz del repo) o,
 * si no está definida, la carpeta hermana `vendelier-fotos-demo` junto al repositorio.
 */
export function demoAssetsRoot(): string | null {
  const configured = process.env.VENDELIER_DEMO_ASSETS?.trim();
  const candidate = configured
    ? isAbsolute(configured) ? configured : resolve(repoRoot, configured)
    : resolve(repoRoot, "..", "vendelier-fotos-demo");
  return existsSync(candidate) && statSync(candidate).isDirectory() ? candidate : null;
}

export type PhotoCredit = { author: string; source: string; license: string; url?: string };

export type StoreAssets = {
  folder: string | null;
  credits: Map<string, PhotoCredit>;
  /** Problemas con credits.json (se informan, no detienen el seed). */
  warnings: string[];
};

function readCredits(folder: string, warnings: string[]): Map<string, PhotoCredit> {
  const credits = new Map<string, PhotoCredit>();
  const file = join(folder, "credits.json");
  if (!existsSync(file)) return credits;
  let raw: unknown;
  try {
    raw = readJson(file);
  } catch (error) {
    warnings.push(`${file}: JSON inválido (${(error as Error).message}).`);
    return credits;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    warnings.push(`${file}: debe ser un objeto { "<archivo>": { author, source, license, url? } }.`);
    return credits;
  }
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (name === "$comment") continue;
    const entry = value as Partial<PhotoCredit> | null;
    const valid =
      entry && typeof entry === "object" &&
      typeof entry.author === "string" && entry.author.trim() !== "" &&
      typeof entry.source === "string" && entry.source.trim() !== "" &&
      typeof entry.license === "string" && entry.license.trim() !== "" &&
      (entry.url === undefined || (typeof entry.url === "string" && /^https:\/\//.test(entry.url)));
    if (!valid) {
      warnings.push(`${file}: "${name}" necesita author, source y license (y url https opcional).`);
      continue;
    }
    credits.set(name.toLowerCase(), { author: entry.author!.trim(), source: entry.source!.trim(), license: entry.license!.trim(), url: entry.url });
  }
  return credits;
}

export function storeAssets(slug: string): StoreAssets {
  const root = demoAssetsRoot();
  const folder = root ? join(root, slug) : null;
  if (!folder || !existsSync(folder)) return { folder: null, credits: new Map(), warnings: [] };
  const warnings: string[] = [];
  return { folder, credits: readCredits(folder, warnings), warnings };
}

export type PhotoMatch =
  | { kind: "photo"; file: string; name: string; credit: PhotoCredit }
  | { kind: "missing"; reason: string | null };

/**
 * Busca la foto de un elemento. `explicit` es el nombre indicado en store.json; si no hay,
 * se prueban `<baseName>.<ext>`. Una foto sin crédito en credits.json no se usa.
 */
export function findPhoto(assets: StoreAssets, explicit: string | null, baseName: string): PhotoMatch {
  if (!assets.folder) {
    return { kind: "missing", reason: explicit ? `no existe la carpeta de fotos para "${explicit}"` : null };
  }
  const files = readdirSync(assets.folder);
  const byLower = new Map(files.map((file) => [file.toLowerCase(), file]));
  let name: string | undefined;
  if (explicit) {
    name = byLower.get(explicit.toLowerCase());
    if (!name) return { kind: "missing", reason: `no se encontró ${join(assets.folder, explicit)}` };
  } else {
    name = IMAGE_EXTENSIONS.map((extension) => byLower.get(`${baseName}${extension}`.toLowerCase())).find(Boolean);
    if (!name) return { kind: "missing", reason: null };
  }
  const credit = assets.credits.get(name.toLowerCase());
  if (!credit) {
    return { kind: "missing", reason: `${name} no tiene crédito en credits.json; se usa una ilustración sintética` };
  }
  return { kind: "photo", file: join(assets.folder, name), name, credit };
}

export function relativeToRepo(path: string): string {
  return path.startsWith(repoRoot) ? path.slice(repoRoot.length) : path;
}
