import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  createDatabase,
  findLoginAccount,
  findMemberTenant,
  findOwnerTenant,
  findPublishedTenant,
  getPlatformAuditLogs,
  getPlatformOverview,
  MembershipRole,
  OrderStatus,
  registerOwner,
  setPlatformTenantStatus,
  ThemeScope,
  withTenant,
} from "../src/index.js";

function urls() {
  const migrationUrl = process.env.DATABASE_MIGRATION_URL;
  const applicationUrl = process.env.DATABASE_URL;
  assert.ok(migrationUrl && applicationUrl, "Set both database URLs before running the database tests.");
  return { migrationUrl, applicationUrl };
}

type Identity = Awaited<ReturnType<typeof registerOwner>>;

/** Borra los datos de prueba con el rol de migración (incluida la bitácora de auditoría, que es de solo anexado). */
async function cleanup(migrator: ReturnType<typeof createDatabase>, identities: Identity[]) {
  const tenantIds = identities.map(({ tenantId }) => tenantId);
  const userIds = identities.map(({ userId }) => userId);
  await migrator.$transaction([
    migrator.$executeRaw`SELECT set_config('vendelier.audit_maintenance', 'on', true)`,
    migrator.platformAuditLog.deleteMany({ where: { targetTenantId: { in: tenantIds } } }),
    migrator.orderItem.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.order.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.productVariant.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.productOptionValue.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.productOption.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.product.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.mediaAsset.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.tenantThemeSettings.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.membership.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.tenant.deleteMany({ where: { id: { in: tenantIds } } }),
    migrator.user.deleteMany({ where: { id: { in: userIds } } }),
  ]);
}

test("options, values and variants are isolated per tenant and reject cross-tenant references", async () => {
  const { migrationUrl, applicationUrl } = urls();
  const migrator = createDatabase(migrationUrl);
  const application = createDatabase(applicationUrl);
  const fixture = randomUUID();
  const identities: Identity[] = [];

  try {
    const owner = await registerOwner(application, {
      email: `variants-a-${fixture}@example.test`, passwordHash: "test-credential-hash", name: "Variants A", slug: `variants-a-${fixture}`,
    });
    identities.push(owner);
    const other = await registerOwner(application, {
      email: `variants-b-${fixture}@example.test`, passwordHash: "test-credential-hash", name: "Variants B", slug: `variants-b-${fixture}`,
    });
    identities.push(other);

    // Catálogo del segundo tenant: producto con opción, valor y variante.
    const foreign = await withTenant(application, other.tenantId, async (tx) => {
      const product = await tx.product.create({
        data: { tenantId: other.tenantId, name: "Foreign", description: "Fixture", sku: "SHARED", priceCents: 1000, stock: 3 },
      });
      const option = await tx.productOption.create({ data: { tenantId: other.tenantId, productId: product.id, name: "Size" } });
      const value = await tx.productOptionValue.create({ data: { tenantId: other.tenantId, optionId: option.id, value: "M" } });
      const variant = await tx.productVariant.create({
        data: { tenantId: other.tenantId, productId: product.id, title: "M", sku: "SHARED-M", priceCents: 1000, stock: 3, selectedOptions: { Size: "M" } },
      });
      return { product, option, value, variant };
    });

    const mine = await withTenant(application, owner.tenantId, async (tx) => {
      // El mismo SKU en otro tenant no choca: la unicidad es por tenant.
      const product = await tx.product.create({
        data: { tenantId: owner.tenantId, name: "Mine", description: "Fixture", sku: "SHARED", priceCents: 2000, stock: 5 },
      });
      const second = await tx.product.create({
        data: { tenantId: owner.tenantId, name: "Second", description: "Fixture", sku: "SECOND", priceCents: 500, stock: 1 },
      });
      const option = await tx.productOption.create({ data: { tenantId: owner.tenantId, productId: product.id, name: "Size" } });
      const value = await tx.productOptionValue.create({ data: { tenantId: owner.tenantId, optionId: option.id, value: "M" } });
      const variant = await tx.productVariant.create({
        data: { tenantId: owner.tenantId, productId: product.id, title: "M", sku: "SHARED-M", priceCents: 2000, stock: 5, selectedOptions: { Size: "M" } },
      });
      const secondVariant = await tx.productVariant.create({
        data: { tenantId: owner.tenantId, productId: second.id, title: "Only", sku: "SECOND-1", priceCents: 500, stock: 1 },
      });

      // RLS: ni lectura ni modificación de las filas del otro tenant.
      assert.equal(await tx.productOption.findUnique({ where: { id: foreign.option.id } }), null);
      assert.equal(await tx.productOptionValue.findUnique({ where: { id: foreign.value.id } }), null);
      assert.equal(await tx.productVariant.findUnique({ where: { id: foreign.variant.id } }), null);
      assert.equal(await tx.productVariant.count(), 2);
      assert.equal((await tx.productVariant.updateMany({ where: { id: foreign.variant.id }, data: { stock: 0 } })).count, 0);
      assert.equal((await tx.productVariant.deleteMany({ where: { id: foreign.variant.id } })).count, 0);
      assert.equal((await tx.productOption.deleteMany({ where: { id: foreign.option.id } })).count, 0);
      return { product, second, option, value, variant, secondVariant };
    });

    await withTenant(application, other.tenantId, async (tx) => {
      assert.equal(await tx.productVariant.count(), 1);
      assert.equal((await tx.productVariant.findUniqueOrThrow({ where: { id: foreign.variant.id } })).stock, 3);
      assert.equal(await tx.productVariant.findUnique({ where: { id: mine.variant.id } }), null);
      assert.equal(await tx.productOption.count(), 1);
      assert.equal(await tx.productOptionValue.count(), 1);
    });
    // Sin contexto de tenant no se ve ninguna fila.
    assert.deepEqual(await application.productVariant.findMany(), []);
    assert.deepEqual(await application.productOption.findMany(), []);
    assert.deepEqual(await application.productOptionValue.findMany(), []);

    // Escribir filas con el tenantId de otro tenant lo bloquea RLS (WITH CHECK).
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.productVariant.create({
        data: { tenantId: other.tenantId, productId: foreign.product.id, title: "L", sku: "X-L", priceCents: 1, stock: 1 },
      }),
    ));
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.productOption.create({ data: { tenantId: other.tenantId, productId: foreign.product.id, name: "Color" } }),
    ));

    // Las claves compuestas impiden colgar filas propias de productos/opciones ajenos.
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.productVariant.create({
        data: { tenantId: owner.tenantId, productId: foreign.product.id, title: "L", sku: "X-L", priceCents: 1, stock: 1 },
      }),
    ), { code: "P2003" });
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.productOption.create({ data: { tenantId: owner.tenantId, productId: foreign.product.id, name: "Color" } }),
    ), { code: "P2003" });
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.productOptionValue.create({ data: { tenantId: owner.tenantId, optionId: foreign.option.id, value: "XL" } }),
    ), { code: "P2003" });

    // Unicidad dentro del tenant.
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.productVariant.create({
        data: { tenantId: owner.tenantId, productId: mine.second.id, title: "Other", sku: "SHARED-M", priceCents: 1, stock: 1 },
      }),
    ), { code: "P2002" });
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.productOptionValue.create({ data: { tenantId: owner.tenantId, optionId: mine.option.id, value: "M" } }),
    ), { code: "P2002" });

    // CHECKs de sanidad.
    const badVariants = [
      { title: "Neg", sku: "NEG-1", priceCents: 100, stock: -1 },
      { title: "NegPrice", sku: "NEG-2", priceCents: -1, stock: 1 },
      { title: "   ", sku: "BLANK-1", priceCents: 1, stock: 1 },
      { title: "NoSku", sku: " ", priceCents: 1, stock: 1 },
    ];
    for (const bad of badVariants) {
      await assert.rejects(
        withTenant(application, owner.tenantId, (tx) =>
          tx.productVariant.create({ data: { tenantId: owner.tenantId, productId: mine.second.id, ...bad } }),
        ),
        Error,
        `variant ${bad.sku} must be rejected`,
      );
    }
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.productVariant.create({
        data: { tenantId: owner.tenantId, productId: mine.second.id, title: "Arr", sku: "ARR-1", priceCents: 1, stock: 1, selectedOptions: ["M"] },
      }),
    ));
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.productOptionValue.create({ data: { tenantId: owner.tenantId, optionId: mine.option.id, value: " " } }),
    ));

    // Líneas de pedido: la variante debe pertenecer al mismo producto (y tenant).
    const order = await withTenant(application, owner.tenantId, async (tx) => {
      const created = await tx.order.create({
        data: {
          tenantId: owner.tenantId, number: fixture, checkoutKey: fixture, customerName: "Shopper",
          customerEmail: "shopper@example.test", customerAddress: "Address", totalCents: 2000,
        },
      });
      await tx.orderItem.create({
        data: {
          tenantId: owner.tenantId, orderId: created.id, productId: mine.product.id, variantId: mine.variant.id,
          variantTitle: "M", name: "Mine", sku: "SHARED-M", quantity: 1, priceCents: 2000,
        },
      });
      // Una línea sin variante sigue siendo válida.
      await tx.orderItem.create({
        data: { tenantId: owner.tenantId, orderId: created.id, productId: mine.second.id, name: "Second", sku: "SECOND", quantity: 1, priceCents: 500 },
      });
      return created;
    });
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.orderItem.create({
        data: {
          tenantId: owner.tenantId, orderId: order.id, productId: mine.product.id, variantId: mine.secondVariant.id,
          name: "Mismatch", sku: "SECOND-1", quantity: 1, priceCents: 500,
        },
      }),
    ), { code: "P2003" });
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.orderItem.create({
        data: {
          tenantId: owner.tenantId, orderId: order.id, productId: mine.product.id, variantId: foreign.variant.id,
          name: "Foreign", sku: "SHARED-M", quantity: 1, priceCents: 1,
        },
      }),
    ), { code: "P2003" });

    // Una variante con pedidos no se puede borrar; el producto tampoco.
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.productVariant.delete({ where: { id: mine.variant.id } }),
    ), { code: "P2003" });
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.product.delete({ where: { id: mine.product.id } }),
    ), { code: "P2003" });

    // Un producto sin pedidos arrastra opciones, valores y variantes al borrarse.
    const disposable = await withTenant(application, owner.tenantId, async (tx) => {
      const product = await tx.product.create({
        data: { tenantId: owner.tenantId, name: "Disposable", description: "Fixture", sku: "TMP", priceCents: 1, stock: 1 },
      });
      const option = await tx.productOption.create({ data: { tenantId: owner.tenantId, productId: product.id, name: "Color" } });
      await tx.productOptionValue.create({ data: { tenantId: owner.tenantId, optionId: option.id, value: "Red" } });
      await tx.productVariant.create({
        data: { tenantId: owner.tenantId, productId: product.id, title: "Red", sku: "TMP-R", priceCents: 1, stock: 1, selectedOptions: { Color: "Red" } },
      });
      return product;
    });
    await withTenant(application, owner.tenantId, async (tx) => {
      await tx.product.delete({ where: { id: disposable.id } });
      assert.equal(await tx.productOption.count({ where: { productId: disposable.id } }), 0);
      assert.equal(await tx.productVariant.count({ where: { productId: disposable.id } }), 0);
      assert.equal(await tx.productOptionValue.count({ where: { option: { productId: disposable.id } } }), 0);
    });
    // El otro tenant no perdió nada.
    await withTenant(application, other.tenantId, async (tx) => {
      assert.equal(await tx.productVariant.count(), 1);
    });

    // Descuento atómico de stock por variante: nunca baja de cero.
    await withTenant(application, owner.tenantId, async (tx) => {
      const sold = await tx.productVariant.updateMany({
        where: { id: mine.variant.id, stock: { gte: 5 } },
        data: { stock: { decrement: 5 } },
      });
      assert.equal(sold.count, 1);
      const oversold = await tx.productVariant.updateMany({
        where: { id: mine.variant.id, stock: { gte: 1 } },
        data: { stock: { decrement: 1 } },
      });
      assert.equal(oversold.count, 0);
      assert.equal((await tx.productVariant.findUniqueOrThrow({ where: { id: mine.variant.id } })).stock, 0);
    });
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.productVariant.update({ where: { id: mine.variant.id }, data: { stock: { decrement: 1 } } }),
    ));
  } finally {
    try {
      await cleanup(migrator, identities);
    } finally {
      await Promise.all([application.$disconnect(), migrator.$disconnect()]);
    }
  }
});

test("platform suspension is audited, hides the tenant and the audit log is append-only", async () => {
  const { migrationUrl, applicationUrl } = urls();
  const migrator = createDatabase(migrationUrl);
  const application = createDatabase(applicationUrl);
  const fixture = randomUUID();
  const identities: Identity[] = [];
  const slug = `audit-${fixture}`;

  try {
    const owner = await registerOwner(application, {
      email: `audit-${fixture}@example.test`, passwordHash: "test-credential-hash", name: "Audit Store", slug,
    });
    identities.push(owner);
    await withTenant(application, owner.tenantId, (tx) =>
      tx.tenant.update({ where: { id: owner.tenantId }, data: { publishedAt: new Date() } }),
    );
    assert.equal((await findPublishedTenant(application, slug))?.id, owner.tenantId);
    assert.equal((await findOwnerTenant(application, owner.userId))?.id, owner.tenantId);
    assert.equal((await findMemberTenant(application, owner.userId))?.id, owner.tenantId);

    // vendelier_app no puede tocar la bitácora directamente (ni leer, ni escribir).
    await assert.rejects(application.$queryRaw`SELECT id FROM public.platform_audit_logs`, { code: "P2010" });
    await assert.rejects(application.platformAuditLog.create({
      data: { actor: "intruder", action: "tenant.suspended", targetTenantId: owner.tenantId, targetSlug: slug },
    }));
    await assert.rejects(application.$executeRaw`DELETE FROM public.platform_audit_logs`, { code: "P2010" });

    // Suspender: queda registrado y la tienda deja de resolverse.
    const suspended = await setPlatformTenantStatus(application, {
      slug, status: "suspended", actor: "platform:test", reason: "Pruebas de auditoría",
    });
    assert.equal(suspended?.status, "suspended");
    assert.equal(await findPublishedTenant(application, slug), null);
    assert.equal(await findOwnerTenant(application, owner.userId), null);
    assert.equal(await findMemberTenant(application, owner.userId), null);
    const overview = await getPlatformOverview(application);
    assert.equal(overview.tenants.find((tenant) => tenant.slug === slug)?.status, "suspended");

    // Un tenant suspendido tampoco puede volver a publicarse desde su propio contexto.
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.tenant.update({ where: { id: owner.tenantId }, data: { publishedAt: new Date() } }),
    ));

    // Reactivar: se registra de nuevo y la tienda vuelve a resolverse.
    assert.equal((await setPlatformTenantStatus(application, { slug, status: "active", actor: "platform:test" }))?.status, "active");
    assert.equal((await findPublishedTenant(application, slug))?.id, owner.tenantId);
    assert.equal(await setPlatformTenantStatus(application, { slug: `missing-${fixture}`, status: "suspended", actor: "platform:test" }), null);

    const entries = (await getPlatformAuditLogs(application, 200)).filter((entry) => entry.targetSlug === slug);
    assert.deepEqual(entries.map((entry) => entry.action).sort(), ["tenant.activated", "tenant.suspended"]);
    const suspension = entries.find((entry) => entry.action === "tenant.suspended");
    assert.equal(suspension?.actor, "platform:test");
    assert.deepEqual(suspension?.details, { status: "suspended", reason: "Pruebas de auditoría" });
    assert.equal(await getPlatformAuditLogs(application, 0).then((rows) => rows.length <= 1), true);

    // Bitácora de solo anexado, incluso para el rol propietario (migrator).
    const row = await migrator.platformAuditLog.findFirstOrThrow({ where: { targetTenantId: owner.tenantId } });
    await assert.rejects(migrator.platformAuditLog.update({ where: { id: row.id }, data: { actor: "tampered" } }), /append-only/);
    await assert.rejects(migrator.platformAuditLog.delete({ where: { id: row.id } }), /append-only/);
    await assert.rejects(migrator.platformAuditLog.deleteMany({ where: { targetTenantId: owner.tenantId } }), /append-only/);
    await assert.rejects(migrator.$executeRaw`TRUNCATE public.platform_audit_logs`, /append-only/);
    // Formato inválido.
    await assert.rejects(migrator.platformAuditLog.create({
      data: { actor: "seed", action: "Not Valid", targetTenantId: owner.tenantId, targetSlug: slug },
    }));
    await assert.rejects(migrator.platformAuditLog.create({
      data: { actor: " ", action: "tenant.checked", targetTenantId: owner.tenantId, targetSlug: slug },
    }));
    assert.equal(await migrator.platformAuditLog.count({ where: { targetTenantId: owner.tenantId } }), 2);
  } finally {
    try {
      await cleanup(migrator, identities);
    } finally {
      await Promise.all([application.$disconnect(), migrator.$disconnect()]);
    }
  }
});

test("the demo seed leaves three published, consistent tenants", async () => {
  const { migrationUrl } = urls();
  const migrator = createDatabase(migrationUrl);
  const hexColor = /^#[\da-fA-F]{6}$/;
  const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

  try {
    const tenants = await migrator.tenant.findMany({
      where: { slug: { in: ["urban-kicks", "casa-studio", "bloom"] } },
      include: {
        themes: true,
        products: { include: { variants: true, options: { include: { values: true } } } },
        orders: { include: { items: true } },
        memberships: { include: { user: true } },
        mediaAssets: true,
        auditLogs: true,
      },
      orderBy: { slug: "asc" },
    });
    assert.deepEqual(tenants.map(({ slug }) => slug), ["bloom", "casa-studio", "urban-kicks"]);

    for (const tenant of tenants) {
      assert.ok(tenant.publishedAt, `${tenant.slug} must be published`);
      assert.equal(tenant.status, "ACTIVE");
      assert.ok(tenant.auditLogs.some((entry) => entry.action === "tenant.published"), `${tenant.slug} has a publication audit entry`);

      // Temas en formato AppearanceTheme, publicados en ambos ámbitos.
      assert.deepEqual(tenant.themes.map(({ scope }) => scope).sort(), [ThemeScope.STOREFRONT, ThemeScope.STUDIO].sort());
      const mediaIds = new Set(tenant.mediaAssets.map(({ id }) => id));
      for (const theme of tenant.themes) {
        assert.ok(theme.version >= 1 && theme.publishedAt);
        for (const json of [theme.draftJson, theme.publishedJson]) {
          const value = json as Record<string, any>;
          assert.equal(typeof value.displayName, "string");
          assert.ok(value.displayName.length > 0);
          for (const key of ["logoId", "bannerId"]) {
            assert.ok(value[key] === null || (uuid.test(value[key]) && mediaIds.has(value[key])), `${key} references a tenant media asset`);
          }
          for (const mode of ["light", "dark"]) {
            for (const colorKey of ["background", "surface", "text", "accent"]) {
              assert.match(value[mode][colorKey], hexColor);
            }
          }
        }
      }

      // Cuentas: propietario más un integrante por cada rol de equipo, con hash scrypt.
      assert.deepEqual(
        tenant.memberships.map(({ role }) => role).sort(),
        [MembershipRole.ADMIN, MembershipRole.ANALYST, MembershipRole.CATALOG, MembershipRole.ORDERS, MembershipRole.OWNER].sort(),
      );
      for (const { user } of tenant.memberships) {
        assert.match(user.passwordHash, /^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{128}$/);
      }

      // Catálogo: SKU, precio, imagen del propio tenant y stock coherente con las variantes.
      assert.ok(tenant.products.length >= 3);
      assert.ok(tenant.products.some((product) => product.variants.length > 0));
      assert.ok(tenant.products.some((product) => product.variants.length === 0));
      for (const product of tenant.products) {
        assert.ok(product.sku && product.priceCents > 0);
        assert.ok(product.imageId === null || mediaIds.has(product.imageId));
        if (product.variants.length > 0) {
          assert.equal(product.stock, product.variants.reduce((sum, { stock }) => sum + stock, 0), `${product.sku} stock equals its variants`);
          const optionValues = new Map(product.options.map((option) => [option.name, new Set(option.values.map(({ value }) => value))]));
          for (const variant of product.variants) {
            for (const [name, value] of Object.entries(variant.selectedOptions as Record<string, string>)) {
              assert.ok(optionValues.get(name)?.has(value), `${variant.sku} uses a declared option value`);
            }
          }
        }
      }

      // Pedidos: pendientes y cumplidos, con total igual a la suma de sus líneas.
      const statuses = new Set(tenant.orders.map(({ status }) => status));
      assert.ok(statuses.has(OrderStatus.PENDING) && statuses.has(OrderStatus.FULFILLED));
      for (const order of tenant.orders) {
        assert.ok(order.items.length > 0);
        assert.equal(order.totalCents, order.items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0), `${order.number} total`);
      }
    }

    // Las cuentas demo pueden autenticarse a través de la API de plataforma.
    const application = createDatabase(urls().applicationUrl);
    try {
      const account = await findLoginAccount(application, "owner@urbankicks.mx");
      assert.match(account?.passwordHash ?? "", /^scrypt-v1:/);
    } finally {
      await application.$disconnect();
    }
  } finally {
    await migrator.$disconnect();
  }
});
