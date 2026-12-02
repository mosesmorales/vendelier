import { randomBytes, randomUUID, scrypt } from "node:crypto";
import { createDatabase, MembershipRole, OrderStatus, ThemeRevisionState, ThemeScope } from "../src/index.js";
import type { Prisma } from "../src/index.js";
import { DEMO_PASSWORD, demoTenants, STAFF_ROLES, type DemoTenant } from "./seed-data.js";
import { mediaAvailable, mediaSkipReason, renderDemoImage } from "./seed-media.js";

/*
 * Seed de demostración. Es idempotente: cada entidad se busca por su clave natural
 * (slug, email, SKU, número de pedido) y solo se crea si falta. Los cambios que el
 * propietario haga desde Studio (temas publicados varias veces, productos editados,
 * estado suspendido) no se sobrescriben al volver a ejecutarlo.
 */

const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const DAY_MS = 24 * 60 * 60 * 1000;

function hashDemoPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, SCRYPT_OPTIONS, (error, key) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(`scrypt-v1:${salt.toString("hex")}:${key.toString("hex")}`);
    });
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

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

async function seedAccounts(tx: Transaction, tenantId: string, demo: DemoTenant) {
  const domain = demo.ownerEmail.split("@")[1];
  const accounts = [
    { email: demo.ownerEmail, role: MembershipRole.OWNER },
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

async function createMediaAsset(
  tx: Transaction,
  tenantId: string,
  kind: "product" | "logo" | "banner",
  label: string,
  demo: DemoTenant,
  index = 0,
) {
  const image = await renderDemoImage(tenantId, kind, label, demo, index);
  await tx.mediaAsset.create({ data: { id: image.id, tenantId, byteLength: image.byteLength } });
  return image.id;
}

async function seedThemes(tx: Transaction, tenantId: string, ownerId: string, demo: DemoTenant, publishedAt: Date) {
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

    if (!logoId && mediaAvailable) logoId = await createMediaAsset(tx, tenantId, "logo", demo.name, demo);
    if (!bannerId && mediaAvailable) bannerId = await createMediaAsset(tx, tenantId, "banner", demo.tagline, demo);

    const theme = {
      displayName: demo.name,
      logoId,
      bannerId,
      light: { background: "#FAF9F6", surface: demo.surface, text: "#141414", accent: demo.accent },
      dark: { background: "#141414", surface: "#242424", text: "#FAF9F6", accent: demo.accent },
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
const themeConfigs: Record<string, (demo: DemoTenant) => Record<string, unknown>> = {
  "urban-kicks": (demo) => ({
    settings: { bodyFont: "system", headingFont: "system", cornerStyle: "square" },
    groups: { header: { sections: { header: { type: "header", settings: { tagline: demo.tagline } } }, order: ["header"] } },
    templates: {
      index: {
        sections: {
          hero_01: { type: "hero", settings: { title: "Nueva temporada, nuevo paso", subtitle: demo.tagline, buttonText: "Comprar ahora", buttonUrl: "/tiendas/urban-kicks", alignment: "left" } },
          featured_01: { type: "featured-products", settings: { title: "Lo más buscado", limit: 8, columns: "4", showDescription: false } },
        },
        order: ["hero_01", "featured_01"],
      },
    },
  }),
  "casa-studio": (demo) => ({
    settings: { bodyFont: "serif", headingFont: "serif", cornerStyle: "rounded" },
    groups: { footer: { sections: { footer: { type: "footer", settings: { text: "Piezas hechas a mano en pequeños lotes.", showPoweredBy: true } } }, order: ["footer"] } },
    templates: {
      index: {
        sections: {
          hero_01: { type: "hero", settings: { title: demo.tagline, subtitle: "Cerámica, textiles y madera para tu casa.", buttonText: "", buttonUrl: "", alignment: "center" } },
          story_01: { type: "rich-text", settings: { heading: "Hecho con calma", body: "Cada pieza pasa por las manos de quien la crea. Por eso no hay dos iguales.", alignment: "center" } },
          featured_01: { type: "featured-products", settings: { title: "Colección del taller", limit: 6, columns: "3", showDescription: true } },
        },
        order: ["hero_01", "story_01", "featured_01"],
      },
    },
  }),
  bloom: (demo) => ({
    settings: { bodyFont: "humanist", headingFont: "humanist", cornerStyle: "rounded" },
    templates: {
      index: {
        sections: {
          featured_01: { type: "featured-products", settings: { title: "De temporada", limit: 12, columns: "2", showDescription: true } },
          hero_01: { type: "hero", settings: { title: demo.name, subtitle: demo.tagline, buttonText: "Ver el catálogo", buttonUrl: "/tiendas/bloom", alignment: "left" } },
        },
        order: ["featured_01", "hero_01"],
      },
    },
  }),
};

async function seedStoreTheme(tx: Transaction, tenantId: string, ownerId: string, demo: DemoTenant, publishedAt: Date) {
  if (await tx.storeTheme.findUnique({ where: { tenantId }, select: { tenantId: true } })) return;

  const config = (themeConfigs[demo.slug]?.(demo) ?? {}) as Prisma.InputJsonValue;
  const base = { tenantId, themeId: "atelier", themeVersion: "1.0.0", config, createdById: ownerId };
  const live = await tx.themeRevision.create({
    data: { ...base, number: 1, state: ThemeRevisionState.PUBLISHED, publishedAt, publishedById: ownerId },
  });
  const draft = await tx.themeRevision.create({ data: { ...base, number: 2 } });
  await tx.storeTheme.create({
    data: {
      tenantId,
      themeId: "atelier",
      themeVersion: "1.0.0",
      draftRevisionId: draft.id,
      publishedRevisionId: live.id,
      revisionCounter: 2,
    },
  });
}

async function seedProducts(tx: Transaction, tenantId: string, demo: DemoTenant) {
  for (const [index, input] of demo.products.entries()) {
    let product = await tx.product.findUnique({
      where: { tenantId_sku: { tenantId, sku: input.sku } },
      select: { id: true, imageId: true },
    });

    if (!product) {
      const stock = input.variants.length > 0 ? input.variants.reduce((sum, v) => sum + v.stock, 0) : input.stock;
      product = await tx.product.create({
        data: {
          tenantId,
          name: input.name,
          description: input.description,
          sku: input.sku,
          priceCents: input.priceCents,
          stock,
        },
        select: { id: true, imageId: true },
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

    if (!product.imageId && mediaAvailable) {
      const imageId = await createMediaAsset(tx, tenantId, "product", input.name, demo, index + 1);
      await tx.product.update({ where: { tenantId_id: { tenantId, id: product.id } }, data: { imageId } });
    }
  }
}

async function seedOrders(tx: Transaction, tenantId: string, demo: DemoTenant) {
  const prefix = `VD-${demo.slug.slice(0, 3).toUpperCase()}`;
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
  for (const [index, spec] of demo.orders.entries()) {
    const number = `${prefix}-${spec.suffix}`;
    if (await tx.order.findUnique({ where: { tenantId_number: { tenantId, number } }, select: { id: true } })) continue;

    const lines = spec.items.map(({ sku, quantity }) => {
      const item = sellable.get(sku);
      if (!item) throw new Error(`El SKU ${sku} del pedido ${number} no existe en el catálogo de ${demo.slug}.`);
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
        status: OrderStatus[spec.status],
        createdAt: new Date(now - spec.daysAgo * DAY_MS - index * 60 * 60 * 1000),
      },
      select: { id: true },
    });
    await tx.orderItem.createMany({ data: lines.map((line) => ({ tenantId, orderId: order.id, ...line })) });
  }
}

try {
  const publishedAt = new Date();

  for (const demo of demoTenants) {
    await database.$transaction(
      async (tx) => {
        const tenant = await tx.tenant.upsert({
          where: { slug: demo.slug },
          update: {},
          create: { slug: demo.slug, name: demo.name, publishedAt },
          select: { id: true, status: true, publishedAt: true },
        });
        if (tenant.status !== "ACTIVE") {
          console.warn(`${demo.slug} está suspendida: se conserva su estado (actívala desde Control de plataforma).`);
        }

        // Publica las tiendas que aún no lo estén; no altera la fecha de las ya publicadas.
        if (!tenant.publishedAt) {
          await tx.tenant.update({ where: { id: tenant.id }, data: { publishedAt } });
        }

        const ownerId = await seedAccounts(tx, tenant.id, demo);
        await seedThemes(tx, tenant.id, ownerId, demo, tenant.publishedAt ?? publishedAt);
        await seedStoreTheme(tx, tenant.id, ownerId, demo, tenant.publishedAt ?? publishedAt);
        await seedProducts(tx, tenant.id, demo);
        await seedOrders(tx, tenant.id, demo);

        const logged = await tx.platformAuditLog.count({
          where: { targetTenantId: tenant.id, action: "tenant.published" },
        });
        if (logged === 0) {
          await tx.platformAuditLog.create({
            data: {
              actor: "seed",
              action: "tenant.published",
              targetTenantId: tenant.id,
              targetSlug: demo.slug,
              details: { source: "seed" },
              createdAt: tenant.publishedAt ?? publishedAt,
            },
          });
        }
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  }

  console.log(`Seed listo: ${demoTenants.map((demo) => demo.slug).join(", ")}.`);
  console.log(`Cuentas: owner/admin/catalogo/pedidos/analista@<dominio de la tienda>. Contraseña demo: ${DEMO_PASSWORD}`);
} finally {
  await database.$disconnect();
}
