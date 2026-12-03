import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase, registerOwner, setStockContext, StockMovementReason, withTenant } from "../src/index.js";

function urls() {
  const migrationUrl = process.env.DATABASE_MIGRATION_URL;
  const applicationUrl = process.env.DATABASE_URL;
  assert.ok(migrationUrl && applicationUrl, "Set both database URLs before running the database tests.");
  return { migrationUrl, applicationUrl };
}

type Identity = Awaited<ReturnType<typeof registerOwner>>;

async function cleanup(migrator: ReturnType<typeof createDatabase>, identities: Identity[]) {
  const tenantIds = identities.map(({ tenantId }) => tenantId);
  await migrator.$transaction([
    migrator.$executeRaw`SELECT set_config('vendelier.audit_maintenance', 'on', true)`,
    migrator.platformAuditLog.deleteMany({ where: { targetTenantId: { in: tenantIds } } }),
    migrator.stockMovement.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.collectionProduct.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.collection.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.orderItem.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.order.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.product.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.membership.deleteMany({ where: { tenantId: { in: tenantIds } } }),
    migrator.tenant.deleteMany({ where: { id: { in: tenantIds } } }),
    migrator.user.deleteMany({ where: { id: { in: identities.map(({ userId }) => userId) } } }),
  ]);
}

async function twoTenants(application: ReturnType<typeof createDatabase>, label: string, identities: Identity[]) {
  const fixture = randomUUID();
  for (const side of ["a", "b"]) {
    identities.push(await registerOwner(application, {
      email: `${label}-${side}-${fixture}@example.test`, passwordHash: "test-credential-hash", name: `${label} ${side}`, slug: `${label}-${side}-${fixture}`,
    }));
  }
  return { owner: identities.at(-2)!, other: identities.at(-1)! };
}

test("handles de producto: se derivan del nombre, son únicos por tienda y validan el formato", async () => {
  const { migrationUrl, applicationUrl } = urls();
  const migrator = createDatabase(migrationUrl);
  const application = createDatabase(applicationUrl);
  const identities: Identity[] = [];
  try {
    const { owner, other } = await twoTenants(application, "handles", identities);
    const base = { description: "Fixture", priceCents: 100, stock: 0 };

    await withTenant(application, other.tenantId, (tx) =>
      tx.product.create({ data: { ...base, tenantId: other.tenantId, name: "Lámpara Arcilla", sku: "X" } }));

    const [first, second, explicit] = await withTenant(application, owner.tenantId, async (tx) => [
      await tx.product.create({ data: { ...base, tenantId: owner.tenantId, name: "Lámpara Arcilla", sku: "A" } }),
      await tx.product.create({ data: { ...base, tenantId: owner.tenantId, name: "Lámpara  arcilla!", sku: "B" } }),
      await tx.product.create({ data: { ...base, tenantId: owner.tenantId, name: "Otra", sku: "C", handle: "mi-handle" } }),
    ]);
    // El handle del otro tenant no cuenta como colisión.
    assert.equal(first.handle, "lampara-arcilla");
    assert.equal(second.handle, "lampara-arcilla-2");
    assert.equal(explicit.handle, "mi-handle");

    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.product.update({ where: { id: explicit.id }, data: { handle: "lampara-arcilla" } })), /Unique constraint/);
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.product.update({ where: { id: explicit.id }, data: { handle: "Con Espacios" } })), /products_handle_format/);
  } finally {
    await cleanup(migrator, identities);
    await Promise.all([migrator.$disconnect(), application.$disconnect()]);
  }
});

test("colecciones aisladas por tienda, sin referencias cruzadas y con borrado en cascada de vínculos", async () => {
  const { migrationUrl, applicationUrl } = urls();
  const migrator = createDatabase(migrationUrl);
  const application = createDatabase(applicationUrl);
  const identities: Identity[] = [];
  try {
    const { owner, other } = await twoTenants(application, "collections", identities);
    const base = { description: "Fixture", priceCents: 100, stock: 1 };

    const foreign = await withTenant(application, other.tenantId, async (tx) => {
      const product = await tx.product.create({ data: { ...base, tenantId: other.tenantId, name: "Ajeno", sku: "F" } });
      const collection = await tx.collection.create({ data: { tenantId: other.tenantId, handle: "verano", title: "Verano" } });
      return { product, collection };
    });

    await withTenant(application, owner.tenantId, async (tx) => {
      const product = await tx.product.create({ data: { ...base, tenantId: owner.tenantId, name: "Propio", sku: "P" } });
      // El mismo handle en otra tienda no choca.
      const collection = await tx.collection.create({ data: { tenantId: owner.tenantId, handle: "verano", title: "Verano", position: 1 } });
      await tx.collectionProduct.create({ data: { tenantId: owner.tenantId, collectionId: collection.id, productId: product.id } });

      assert.equal(await tx.collection.findUnique({ where: { id: foreign.collection.id } }), null);
      assert.equal((await tx.collection.findMany()).length, 1);
      assert.equal((await tx.collectionProduct.findMany()).length, 1);
    });

    // Vincular un producto ajeno falla por la FK compuesta; insertar con otro tenant_id, por RLS.
    await assert.rejects(withTenant(application, owner.tenantId, async (tx) => {
      const mine = await tx.collection.findFirstOrThrow();
      await tx.collectionProduct.create({ data: { tenantId: owner.tenantId, collectionId: mine.id, productId: foreign.product.id } });
    }));
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.collection.create({ data: { tenantId: other.tenantId, handle: "intruso", title: "Intruso" } })));
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.collection.create({ data: { tenantId: owner.tenantId, handle: "Mal Handle", title: "X" } })), /collections_handle_format/);

    // Borrar el producto quita sus vínculos (y la colección sigue).
    await withTenant(application, owner.tenantId, async (tx) => {
      await tx.product.deleteMany({ where: { sku: "P" } });
      assert.equal((await tx.collectionProduct.findMany()).length, 0);
      assert.equal((await tx.collection.findMany()).length, 1);
    });
  } finally {
    await cleanup(migrator, identities);
    await Promise.all([migrator.$disconnect(), application.$disconnect()]);
  }
});

test("movimientos de inventario: los escribe la base con motivo, son de solo lectura y respetan la suma de variantes", async () => {
  const { migrationUrl, applicationUrl } = urls();
  const migrator = createDatabase(migrationUrl);
  const application = createDatabase(applicationUrl);
  const identities: Identity[] = [];
  try {
    const { owner, other } = await twoTenants(application, "stock", identities);

    // Alta: producto con variantes (solo las variantes se registran) y producto sin variantes (se registra al confirmar).
    const catalog = await withTenant(application, owner.tenantId, async (tx) => {
      const tee = await tx.product.create({ data: { tenantId: owner.tenantId, name: "Playera", description: "", sku: "TEE", priceCents: 100, stock: 5 } });
      const small = await tx.productVariant.create({ data: { tenantId: owner.tenantId, productId: tee.id, title: "CH", sku: "TEE-CH", priceCents: 100, stock: 2, selectedOptions: {} } });
      const medium = await tx.productVariant.create({ data: { tenantId: owner.tenantId, productId: tee.id, title: "M", sku: "TEE-M", priceCents: 100, stock: 3, selectedOptions: {} } });
      const mug = await tx.product.create({ data: { tenantId: owner.tenantId, name: "Taza", description: "", sku: "MUG", priceCents: 100, stock: 4 } });
      return { tee, small, medium, mug };
    });
    await withTenant(application, other.tenantId, (tx) =>
      tx.product.create({ data: { tenantId: other.tenantId, name: "Ajeno", description: "", sku: "F", priceCents: 1, stock: 9 } }));

    const opening = await withTenant(application, owner.tenantId, (tx) => tx.stockMovement.findMany({ orderBy: [{ createdAt: "asc" }, { delta: "asc" }] }));
    assert.deepEqual(
      opening.map(({ variantId, productId, delta, balanceAfter, reason }) => [variantId ?? productId, delta, balanceAfter, reason]),
      [
        [catalog.small.id, 2, 2, StockMovementReason.INITIAL],
        [catalog.medium.id, 3, 3, StockMovementReason.INITIAL],
        [catalog.mug.id, 4, 4, StockMovementReason.INITIAL],
      ],
    );

    // Venta: contexto con pedido (FK diferida: el pedido se crea después de descontar) y actor.
    const orderId = randomUUID();
    await withTenant(application, owner.tenantId, async (tx) => {
      await setStockContext(tx, { reason: "sale", orderId, actorId: owner.userId, note: "Checkout de prueba" });
      await tx.productVariant.update({ where: { id: catalog.medium.id }, data: { stock: { decrement: 2 } } });
      // Solo la variante: la base recalcula products.stock al confirmar.
      await tx.product.update({ where: { id: catalog.mug.id }, data: { stock: { decrement: 1 } } });
      await tx.order.create({
        data: { id: orderId, tenantId: owner.tenantId, number: "T-1", checkoutKey: randomUUID(), customerName: "A", customerEmail: "a@b.mx", customerAddress: "X", totalCents: 300 },
      });
    });

    await withTenant(application, owner.tenantId, async (tx) => {
      const sales = await tx.stockMovement.findMany({ where: { reason: StockMovementReason.SALE }, orderBy: [{ createdAt: "asc" }, { delta: "asc" }] });
      assert.equal(sales.length, 2);
      for (const sale of sales) {
        assert.equal(sale.orderId, orderId);
        assert.equal(sale.actorId, owner.userId);
        assert.equal(sale.note, "Checkout de prueba");
      }
      assert.deepEqual(sales.map(({ delta, balanceAfter }) => [delta, balanceAfter]), [[-2, 1], [-1, 3]]);
      assert.equal((await tx.product.findUniqueOrThrow({ where: { id: catalog.tee.id } })).stock, 3, "products.stock = suma de variantes");
      // Sin contexto nuevo en esta transacción: ajuste.
      await tx.productVariant.update({ where: { id: catalog.small.id }, data: { stock: 10 } });
      const adjustment = await tx.stockMovement.findFirstOrThrow({ where: { variantId: catalog.small.id }, orderBy: { createdAt: "desc" } });
      assert.equal(adjustment.reason, StockMovementReason.ADJUSTMENT);
      assert.equal(adjustment.delta, 8);
      // Aislamiento: no ve los movimientos del otro tenant.
      assert.equal(await tx.stockMovement.count({ where: { tenantId: other.tenantId } }), 0);
    });

    // La aplicación no puede escribir, editar ni borrar la bitácora.
    await assert.rejects(withTenant(application, owner.tenantId, (tx) =>
      tx.stockMovement.create({ data: { tenantId: owner.tenantId, productId: catalog.mug.id, delta: 1, balanceAfter: 1, reason: StockMovementReason.RESTOCK } })));
    await assert.rejects(withTenant(application, owner.tenantId, (tx) => tx.stockMovement.updateMany({ data: { note: "x" } })));
    await assert.rejects(withTenant(application, owner.tenantId, (tx) => tx.stockMovement.deleteMany({})));
    // Ni el migrador puede editar un movimiento.
    await assert.rejects(migrator.stockMovement.updateMany({ where: { tenantId: owner.tenantId }, data: { note: "x" } }), /append-only/);

    // Un motivo inválido o un pedido inexistente abortan la transacción.
    await assert.rejects(withTenant(application, owner.tenantId, async (tx) => {
      await setStockContext(tx, { reason: "robo" as never });
      await tx.product.update({ where: { id: catalog.mug.id }, data: { stock: 0 } });
    }));
    await assert.rejects(withTenant(application, owner.tenantId, async (tx) => {
      await setStockContext(tx, { reason: "sale", orderId: randomUUID() });
      await tx.product.update({ where: { id: catalog.mug.id }, data: { stock: 0 } });
    }));
    assert.equal((await withTenant(application, owner.tenantId, (tx) => tx.product.findUniqueOrThrow({ where: { id: catalog.mug.id } }))).stock, 3);
  } finally {
    await cleanup(migrator, identities);
    await Promise.all([migrator.$disconnect(), application.$disconnect()]);
  }
});
