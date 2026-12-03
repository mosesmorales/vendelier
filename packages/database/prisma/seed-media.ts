import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type SharpPipeline = {
  rotate(): SharpPipeline;
  resize(width: number, height: number, options: { fit: "inside" | "cover"; withoutEnlargement?: boolean; position?: string }): SharpPipeline;
  webp(options: { quality: number }): SharpPipeline;
  toBuffer(): Promise<Buffer>;
};
type Sharp = (input: Buffer) => SharpPipeline;

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * `sharp` vive en apps/api (lo usa la API para normalizar subidas). Se resuelve desde allí
 * para no duplicar la dependencia; si no está instalada, el seed continúa sin imágenes.
 */
function loadSharp(): Sharp | null {
  try {
    return createRequire(resolve(repoRoot, "apps/api/package.json"))("sharp") as Sharp;
  } catch {
    return null;
  }
}

const sharp = loadSharp();

export const mediaAvailable = sharp !== null && (process.env.MEDIA_STORAGE || "local") === "local";

export function mediaSkipReason(): string {
  if ((process.env.MEDIA_STORAGE || "local") !== "local") return "MEDIA_STORAGE distinto de local";
  return "sharp no está instalado (ejecuta pnpm install)";
}

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function wrap(label: string, maxChars: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of label.split(" ")) {
    if (current && `${current} ${word}`.length > maxChars) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

type Brand = { accent: string; surface: string };
export type MediaKind = "product" | "logo" | "banner";

/** Ilustración abstracta (sin marcas ni fotografías de terceros) en formato SVG. */
function artwork(kind: MediaKind, label: string, brand: Brand, seed: number): { svg: string; width: number; height: number } {
  const { accent, surface } = brand;
  if (kind === "logo") {
    const initials = escapeXml(label.split(" ").map((word) => word[0]).join("").slice(0, 2).toUpperCase());
    return {
      width: 256,
      height: 256,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">
        <rect width="256" height="256" rx="56" fill="${accent}"/>
        <circle cx="196" cy="60" r="34" fill="${surface}" opacity="0.25"/>
        <text x="128" y="152" font-family="Arial, Helvetica, sans-serif" font-size="96" font-weight="700" fill="${surface}" text-anchor="middle">${initials}</text>
      </svg>`,
    };
  }
  if (kind === "banner") {
    return {
      width: 1600,
      height: 600,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="600">
        <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="${accent}"/><stop offset="1" stop-color="${surface}"/>
        </linearGradient></defs>
        <rect width="1600" height="600" fill="url(#g)"/>
        <circle cx="1320" cy="150" r="260" fill="${surface}" opacity="0.28"/>
        <circle cx="1180" cy="520" r="180" fill="${accent}" opacity="0.35"/>
        <rect x="120" y="360" width="520" height="14" rx="7" fill="${surface}" opacity="0.7"/>
        <text x="120" y="300" font-family="Arial, Helvetica, sans-serif" font-size="108" font-weight="700" fill="${surface}">${escapeXml(label)}</text>
      </svg>`,
    };
  }

  // Producto: tarjeta cuadrada con formas desplazadas según el índice del producto.
  const lines = wrap(label, 16);
  const shift = (seed * 97) % 220;
  const text = lines
    .map((line, index) => `<text x="400" y="${620 + index * 62}" font-family="Arial, Helvetica, sans-serif" font-size="52" font-weight="700" fill="#141414" text-anchor="middle">${escapeXml(line)}</text>`)
    .join("");
  return {
    width: 800,
    height: 800,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${surface}"/><stop offset="1" stop-color="#FFFFFF"/>
      </linearGradient></defs>
      <rect width="800" height="800" fill="url(#g)"/>
      <circle cx="${280 + shift}" cy="${250 + (shift % 90)}" r="190" fill="${accent}" opacity="0.9"/>
      <rect x="${160 + (shift % 120)}" y="300" width="300" height="300" rx="48" fill="${accent}" opacity="0.45" transform="rotate(${(seed * 11) % 40 - 20} 400 450)"/>
      <circle cx="${560 - (shift % 100)}" cy="430" r="86" fill="#FFFFFF" opacity="0.7"/>
      ${text}
    </svg>`,
  };
}

export type StoredImage = { id: string; byteLength: number };

export function mediaRoot(): string {
  return resolve(repoRoot, process.env.MEDIA_ROOT || ".vendelier-local/media");
}

/** Renderiza una imagen sintética y la guarda como `<MEDIA_ROOT>/<tenantId>/<id>.webp`. */
export async function renderDemoImage(
  tenantId: string,
  kind: MediaKind,
  label: string,
  brand: Brand,
  seed = 0,
): Promise<StoredImage> {
  if (!sharp) throw new Error(mediaSkipReason());
  const { svg } = artwork(kind, label, brand, seed);
  return storeWebp(tenantId, await sharp(Buffer.from(svg)).webp({ quality: 82 }).toBuffer());
}

/**
 * Convierte una foto real a WebP (orientación EXIF aplicada, sin metadatos) con el tamaño de su uso:
 * producto/colección hasta 1600 px, logo hasta 512 px y banner recortado a 1600×600.
 */
export async function importDemoPhoto(tenantId: string, kind: MediaKind | "collection", file: string): Promise<StoredImage> {
  if (!sharp) throw new Error(mediaSkipReason());
  let pipeline = sharp(await readFile(file)).rotate();
  pipeline =
    kind === "banner" ? pipeline.resize(1600, 600, { fit: "cover", position: "attention" })
    : kind === "logo" ? pipeline.resize(512, 512, { fit: "inside", withoutEnlargement: true })
    : pipeline.resize(1600, 1600, { fit: "inside", withoutEnlargement: true });
  return storeWebp(tenantId, await pipeline.webp({ quality: 82 }).toBuffer());
}

async function storeWebp(tenantId: string, bytes: Buffer): Promise<StoredImage> {
  const id = randomUUID();
  const file = resolve(mediaRoot(), tenantId, `${id}.webp`);
  const temporary = `${file}.${randomUUID()}.tmp`;
  await mkdir(dirname(file), { recursive: true });
  try {
    await writeFile(temporary, bytes, { flag: "wx" });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  return { id, byteLength: bytes.length };
}
