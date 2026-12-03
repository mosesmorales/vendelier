import { randomBytes, randomUUID, scrypt } from "node:crypto";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { createDatabase, MembershipRole, OrderStatus, setStockContext, ThemeRevisionState, ThemeScope } from "../src/index.js";
import type { Prisma } from "../src/index.js";
import type { StorePackage } from "../src/store-package.js";
import {
  DEMO_PASSWORD,
  demoAssetsRoot,
  findPhoto,
  listStoreSlugs,
  loadStorePackage,
  STAFF_ROLES,
  storeAssets,
  type LoadedStore,
  type StoreAssets,
} from "./demo-stores.js";
import { importDemoPhoto, mediaAvailable, mediaRoot, mediaSkipReason, renderDemoImage } from "./seed-media.js";

/*
 * Seed de demostración a partir de los paquetes demo-stores/<slug>/store.json
 * (formato en docs/database/store-packages.md).
 *
 *   db:seed                       todas las tiendas
 *   db:seed -- --store <slug>     solo esa tienda (se puede repetir)
 *   db:seed -- --reset <slug>     borra el catálogo, pedidos, temas y medios de esa tienda y la recarga
 *
 * Sin --reset es idempotente: cada entidad se busca por su clave natural (slug, email, SKU,
 * handle de colección, número de pedido) y solo se crea si falta. Los cambios que el
 * propietario haga desde Studio (temas publicados varias veces, productos editados, estado
 * suspendido) no se sobrescriben al volver a ejecutarlo.
 */

const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const DAY_MS = 24 * 60 * 60 * 1000;
const USAGE = "Uso: db:seed [-- --store <slug>]... [--reset <slug>]...";

function parseArguments(argv: string[]) {
  const stores = new Set<string>();
  const resets = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") continue;
    const [flag, inline] = arg.split("=", 2) as [string, string | undefined];
    if (flag !== "--store" && flag !== "--reset") throw new Error(`Argumento desconocido: ${arg}. ${USAGE}`);
    const value = inline ?? argv[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} necesita el slug de una tienda. ${USAGE}`);
    for (const slug of value.split(",").map((part) => part.trim()).filter(Boolean)) {
      stores.add(slug);
      if (flag === "--reset") resets.add(slug);
    }
  }
  return { slugs: stores.size > 0 ? [...stores] : listStoreSlugs(), resets };
}

function hashDemoPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return new Promise((resolvePromise, reject) => {
    scrypt(password, salt, 64, SCRYPT_OPTIONS, (error, key) => {
      if (error) {
        reject(error);
        return;
      }
      resolvePromise(`scrypt-v1:${salt.toString("hex")}:${key.toString("hex")}`);
    });
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const { slugs, resets } = parseArguments(process.argv.slice(2));
// Valida todos los paquetes antes de tocar la base de datos.
const stores: LoadedStore[] = slugs.map((slug) => loadStorePackage(slug));

const connectionString = process.env.DATABASE_MIGRATION_URL;
if (!connectionString) {
  throw new Error("DATABASE_MIGRATION_URL is required to seed demo tenants.");
}

const demoPasswordHash = await hashDemoPassword(DEMO_PASSWORD);
const database = createDatabase(connectionString);
type Transaction = Parameters<Parameters<typeof database.$transaction>[0]>[0];

if (!mediaAvailable) {
  console.warn(`Seed sin imágenes: ${mediaSkipReason()}.`);
}

/** Contadores para el resumen final. */
type Report = { photos: number; synthetic: number; warnings: string[] };

async function seedAccounts(tx: Transaction, tenantId: string, store: StorePackage["store"]) {
  const domain = store.ownerEmail.split("@")[1];
  const accounts = [
    { email: store.ownerEmail, role: MembershipRole.OWNER },
    ...STAFF_ROLES.map(({ localPart, role }) => ({ email: `${localPart}@${domain}`, role: MembershipRole[role] })),
  ];

  let ownerId = "";
  for (const account of accounts) {
    const user = await tx.user.upsert({
      where: { email: account.email },
      update: {},
      create: { email: account.email, passwordHash: demoPasswordHash },
      select: { id: true },
    });
    await tx.membership.upsert({
      where: { tenantId_userId: { tenantId, userId: user.id } },
      update: {},
      create: { tenantId, userId: user.id, role: account.role },
    });
    if (account.role === MembershipRole.OWNER) ownerId = user.id;
  }
  return ownerId;
}

type MediaRequest = {
  kind: "product" | "logo" | "banner" | "collection";
  label: string;
  explicit: string | null;
  baseName: string;
  index?: number;
  /** Sin foto real: true genera una ilustración sintética, false deja el elemento sin imagen. */
  synthetic: boolean;
};

async function createMediaAsset(tx: Transaction, tenantId: string, pkg: StorePackage, assets: StoreAssets, report: Report, request: MediaRequest) {
  if (!mediaAvailable) return null;
  const match = findPhoto(assets, request.explicit, request.baseName);
  if (match.kind === "missing" && match.reason) report.warnings.push(`${pkg.store.slug}: ${match.reason}`);

  let image: { id: string; byteLength: number };
  if (match.kind === "photo") {
    image = await importDemoPhoto(tenantId, request.kind, match.file);
    report.photos += 1;
  } else if (request.synthetic && request.kind !== "collection") {
    image = await renderDemoImage(tenantId, request.kind, request.label, pkg.store.colors, request.index ?? 0);
    report.synthetic += 1;
  } else {
    return null;
  }
  await tx.mediaAsset.create({ data: { id: image.id, tenantId, byteLength: image.byteLength } });
  return image.id;
}

async function seedThemes(tx: Transaction, tenantId: string, ownerId: string, pkg: StorePackage, assets: StoreAssets, report: Report, publishedAt: Date) {
  const scopes = [ThemeScope.STUDIO, ThemeScope.STOREFRONT];
  const rows = new Map(
    (await tx.tenantThemeSettings.findMany({ where: { tenantId } })).map((row) => [row.scope, row]),
  );

  // Logo y banner se comparten entre ambos ámbitos: se reutilizan si ya existen y se crean una sola vez si faltan.
  const reusable = (key: "logoId" | "bannerId") =>
    scopes.map((scope) => asRecord(rows.get(scope)?.publishedJson)[key]).find((id): id is string => typeof id === "string") ?? null;
  let logoId = reusable("logoId");
  let bannerId = reusable("bannerId");

  for (const scope of scopes) {
    const existing = rows.get(scope);
    // Una versión > 1 significa que el propietario ya publicó cambios propios: se respetan.
    if (existing && existing.version > 1) continue;

    logoId ??= await createMediaAsset(tx, tenantId, pkg, assets, report, { kind: "logo", label: pkg.store.name, explicit: pkg.assets.logo, baseName: "logo", synthetic: true });
    bannerId ??= await createMediaAsset(tx, tenantId, pkg, assets, report, { kind: "banner", label: pkg.store.tagline, explicit: pkg.assets.banner, baseName: "banner", synthetic: true });

    const theme = {
      displayName: pkg.store.name,
      logoId,
      bannerId,
      light: { background: "#FAF9F6", surface: pkg.store.colors.surface, text: "#141414", accent: pkg.store.colors.accent },
      dark: { background: "#141414", surface: "#242424", text: "#FAF9F6", accent: pkg.store.colors.accent },
    };

    await tx.tenantThemeSettings.upsert({
      where: { tenantId_scope: { tenantId, scope } },
      update: { draftJson: theme, publishedJson: theme, version: 1, publishedAt, updatedById: ownerId },
      create: { tenantId, scope, draftJson: theme, publishedJson: theme, version: 1, publishedAt, updatedById: ownerId },
    });
  }
}

/**
 * Mismo tema Atelier, configuración distinta por tienda (secciones, orden y ajustes). Es un JSON parcial:
 * lo que falta lo completan los valores por defecto del tema al leerlo. Si la tienda ya tiene tema editado, se respeta.
 */
async function seedStoreTheme(tx: Transaction, tenantId: string, ownerId: string, pkg: StorePackage, publishedAt: Date) {
  if (await tx.storeTheme.findUnique({ where: { tenantId }, select: { tenantId: true } })) return;

  const config = pkg.theme.config as Prisma.InputJsonValue;
  const base = { tenantId, themeId: pkg.theme.id, themeVersion: pkg.theme.version, config, createdById: ownerId };
  const live = await tx.themeRevision.create({
    data: { ...base, number: 1, state: ThemeRevisionState.PUBLISHED, publishedAt, publishedById: ownerId },
  });
  const draft = await tx.themeRevision.create({ data: { ...base, number: 2 } });
  await tx.storeTheme.create({
    data: {
      tenantId,
      themeId: pkg.theme.id,
      themeVersion: pkg.theme.version,
      draftRevisionId: draft.id,
      publishedRevisionId: live.id,
      revisionCounter: 2,
    },
  });
}

async function seedProducts(tx: Transaction, tenantId: string, pkg: StorePackage, assets: StoreAssets, report: Report) {
  for (const [index, input] of pkg.products.entries()) {
    let product = await tx.product.findUnique({
      where: { tenantId_sku: { tenantId, sku: input.sku } },
      select: { id: true, imageId: true, handle: true },
    });

    if (!product) {
      // Si el handle ya lo usa otro producto (p. ej. creado desde Studio), la base de datos deriva uno libre.
      const taken = await tx.product.findUnique({ where: { tenantId_handle: { tenantId, handle: input.handle } }, select: { id: true } });
      product = await tx.product.create({
        data: {
          tenantId,
          name: input.name,
          handle: taken ? "" : input.handle,
          description: input.description,
          sku: input.sku,
          priceCents: input.priceCents,
          stock: input.stock,
        },
        select: { id: true, imageId: true, handle: true },
      });

      for (const [optionIndex, option] of input.options.entries()) {
        const created = await tx.productOption.create({
          data: { tenantId, productId: product.id, name: option.name, position: optionIndex },
          select: { id: true },
        });
        await tx.productOptionValue.createMany({
          data: option.values.map((value, position) => ({ tenantId, optionId: created.id, value, position })),
        });
      }

      await tx.productVariant.createMany({
        data: input.variants.map((variant) => ({ tenantId, productId: product!.id, ...variant })),
      });
    }

    if (!product.imageId) {
      const imageId = await createMediaAsset(tx, tenantId, pkg, assets, report, {
        kind: "product", label: input.name, explicit: input.image, baseName: input.handle, index: index + 1, synthetic: true,
      });
      if (imageId) await tx.product.update({ where: { tenantId_id: { tenantId, id: product.id } }, data: { imageId } });
    }
  }
}

async function seedCollections(tx: Transaction, tenantId: string, pkg: StorePackage, assets: StoreAssets, report: Report) {
  const productIds = new Map(
    (await tx.product.findMany({ where: { tenantId, sku: { in: pkg.products.map((product) => product.sku) } }, select: { id: true, sku: true } }))
      .map((product) => [product.sku, product.id]),
  );

  for (const [position, input] of pkg.collections.entries()) {
    // Una colección existente se respeta tal cual (el propietario pudo reordenarla o editarla).
    if (await tx.collection.findUnique({ where: { tenantId_handle: { tenantId, handle: input.handle } }, select: { id: true } })) continue;

    const imageId = await createMediaAsset(tx, tenantId, pkg, assets, report, {
      kind: "collection", label: input.title, explicit: input.image, baseName: `collection-${input.handle}`, synthetic: false,
    });
    const collection = await tx.collection.create({
      data: { tenantId, handle: input.handle, title: input.title, description: input.description, position, imageId },
      select: { id: true },
    });
    await tx.collectionProduct.createMany({
      data: input.products
        .map((sku, index) => ({ productId: productIds.get(sku), position: index }))
        .filter((link): link is { productId: string; position: number } => Boolean(link.productId))
        .map((link) => ({ tenantId, collectionId: collection.id, ...link })),
    });
  }
}

async function seedOrders(tx: Transaction, tenantId: string, pkg: StorePackage) {
  const prefix = `VD-${pkg.store.slug.slice(0, 3).toUpperCase()}`;
  const products = await tx.product.findMany({ where: { tenantId }, include: { variants: true } });

  // SKU de variante (o de producto sin variantes) → datos para la línea de pedido.
  const sellable = new Map<string, { productId: string; variantId: string | null; name: string; variantTitle: string | null; sku: string; priceCents: number }>();
  for (const product of products) {
    if (product.variants.length === 0) {
      sellable.set(product.sku, { productId: product.id, variantId: null, name: product.name, variantTitle: null, sku: product.sku, priceCents: product.priceCents });
    }
    for (const variant of product.variants) {
      sellable.set(variant.sku, { productId: product.id, variantId: variant.id, name: product.name, variantTitle: variant.title, sku: variant.sku, priceCents: variant.priceCents });
    }
  }

  const now = Date.now();
  for (const [index, spec] of pkg.orders.entries()) {
    const number = `${prefix}-${spec.suffix}`;
    if (await tx.order.findUnique({ where: { tenantId_number: { tenantId, number } }, select: { id: true } })) continue;

    const lines = spec.items.map(({ sku, quantity }) => {
      const item = sellable.get(sku);
      if (!item) throw new Error(`El SKU ${sku} del pedido ${number} no existe en el catálogo de ${pkg.store.slug}.`);
      return { ...item, quantity };
    });

    const order = await tx.order.create({
      data: {
        tenantId,
        number,
        checkoutKey: randomUUID(),
        customerName: spec.customer.name,
        customerEmail: spec.customer.email,
        customerAddress: spec.customer.address,
        totalCents: lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0),
        status: spec.status === "fulfilled" ? OrderStatus.FULFILLED : OrderStatus.PENDING,
        createdAt: new Date(now - spec.daysAgo * DAY_MS - index * 60 * 60 * 1000),
      },
      select: { id: true },
    });
    await tx.orderItem.createMany({ data: lines.map((line) => ({ tenantId, orderId: order.id, ...line })) });
  }
}

/**
 * Borra todo lo que el paquete genera para una tienda (conserva la tienda, sus cuentas, su
 * estado y la bitácora de plataforma). Devuelve los medios borrados para eliminar sus
 * archivos una vez confirmada la transacción.
 */
async function resetTenant(tx: Transaction, tenantId: string) {
  const media = await tx.mediaAsset.findMany({ where: { tenantId }, select: { id: true } });
  await tx.stockMovement.deleteMany({ where: { tenantId } });
  await tx.collectionProduct.deleteMany({ where: { tenantId } });
  await tx.collection.deleteMany({ where: { tenantId } });
  await tx.orderItem.deleteMany({ where: { tenantId } });
  await tx.order.deleteMany({ where: { tenantId } });
  await tx.product.deleteMany({ where: { tenantId } }); // opciones, valores, variantes y movimientos en cascada
  await tx.storeTheme.deleteMany({ where: { tenantId } });
  // Las revisiones restauradas apuntan a revisiones anteriores (FK RESTRICT): de la más nueva a la más vieja.
  for (const revision of await tx.themeRevision.findMany({ where: { tenantId }, orderBy: { number: "desc" }, select: { id: true } })) {
    await tx.themeRevision.delete({ where: { id: revision.id } });
  }
  await tx.tenantThemeSettings.deleteMany({ where: { tenantId } });
  await tx.mediaAsset.deleteMany({ where: { tenantId } });
  return media.map(({ id }) => id);
}

const report: Report = { photos: 0, synthetic: 0, warnings: [] };
const orphanFiles: string[] = [];

try {
  const publishedAt = new Date();
  console.log(`Fotos reales: ${demoAssetsRoot() ?? "sin carpeta (VENDELIER_DEMO_ASSETS); se usan ilustraciones sintéticas"}`);

  for (const { slug, data: pkg } of stores) {
    const assets = storeAssets(slug);
    report.warnings.push(...assets.warnings);
    const reset = resets.has(slug);

    const removedMedia = await database.$transaction(
      async (tx) => {
        const tenant = await tx.tenant.upsert({
          where: { slug },
          update: reset ? { name: pkg.store.name } : {},
          create: { slug, name: pkg.store.name, publishedAt },
          select: { id: true, status: true, publishedAt: true },
        });
        if (tenant.status !== "ACTIVE") {
          console.warn(`${slug} está suspendida: se conserva su estado (actívala desde Control de plataforma).`);
        }

        let removed: { tenantId: string; ids: string[] } | null = null;
        if (reset) {
          removed = { tenantId: tenant.id, ids: await resetTenant(tx, tenant.id) };
          await tx.platformAuditLog.create({
            data: { actor: "seed", action: "tenant.reset", targetTenantId: tenant.id, targetSlug: slug, details: { source: "seed", package: `demo-stores/${slug}` } },
          });
        }

        // Publica las tiendas que aún no lo estén; no altera la fecha de las ya publicadas.
        if (!tenant.publishedAt) {
          await tx.tenant.update({ where: { id: tenant.id }, data: { publishedAt } });
        }

        // Todo cambio de stock de esta transacción queda como saldo inicial del seed.
        await setStockContext(tx, { reason: "initial", note: "Seed de demostración" });

        const ownerId = await seedAccounts(tx, tenant.id, pkg.store);
        await seedThemes(tx, tenant.id, ownerId, pkg, assets, report, tenant.publishedAt ?? publishedAt);
        await seedStoreTheme(tx, tenant.id, ownerId, pkg, tenant.publishedAt ?? publishedAt);
        await seedProducts(tx, tenant.id, pkg, assets, report);
        await seedCollections(tx, tenant.id, pkg, assets, report);
        await seedOrders(tx, tenant.id, pkg);

        const logged = await tx.platformAuditLog.count({
          where: { targetTenantId: tenant.id, action: "tenant.published" },
        });
        if (logged === 0) {
          await tx.platformAuditLog.create({
            data: {
              actor: "seed",
              action: "tenant.published",
              targetTenantId: tenant.id,
              targetSlug: slug,
              details: { source: "seed" },
              createdAt: tenant.publishedAt ?? publishedAt,
            },
          });
        }
        return removed;
      },
      { timeout: 120_000, maxWait: 10_000 },
    );

    if (removedMedia) {
      for (const id of removedMedia.ids) orphanFiles.push(resolve(mediaRoot(), removedMedia.tenantId, `${id}.webp`));
    }
    console.log(`${reset ? "Recargada" : "Lista"}: ${slug}`);
  }

  // Archivos de los medios borrados por --reset (solo tras confirmar la transacción).
  await Promise.all(orphanFiles.map((file) => rm(file, { force: true })));

  for (const warning of report.warnings) console.warn(`Aviso: ${warning}`);
  console.log(`Seed listo: ${stores.map((store) => store.slug).join(", ")}. Imágenes nuevas: ${report.photos} fotos reales, ${report.synthetic} sintéticas.`);
  console.log(`Cuentas: owner/admin/catalogo/pedidos/analista@<dominio de la tienda>. Contraseña demo: ${DEMO_PASSWORD}`);
} finally {
  await database.$disconnect();
}
