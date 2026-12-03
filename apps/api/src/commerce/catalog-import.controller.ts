import { Body, ConflictException, Controller, Header, Headers, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { type TenantTransaction, setStockContext, withTenant } from "@vendelier/database";
import { AuthService } from "./auth.service.js";
import {
  type ExistingCollection,
  type ImportError,
  type PlannedCollection,
  type PlannedProduct,
  parseCsvCatalog,
  parseJsonCatalog,
  planImport,
} from "./catalog-import.js";
import { hasDatabaseError } from "./database-errors.js";
import { DatabaseService } from "./database.service.js";
import { CatalogImportDto } from "./dto.js";

@ApiTags("Studio")
@ApiCookieAuth()
@Controller("studio/catalog")
export class CatalogImportController {
  constructor(private readonly auth: AuthService, private readonly database: DatabaseService) {}

  /**
   * Validates a catalog file and, unless `dryRun`, applies it in one transaction. All or nothing: when any row
   * has an error nothing is written. Products are matched by SKU and collections by handle, so importing the
   * same file twice only skips.
   */
  @Post("import")
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  async import(@Headers("cookie") cookie: string | undefined, @Body() input: CatalogImportDto) {
    const { tenantId, userId } = await this.auth.requireSession(cookie, ["owner", "admin", "catalog"]);
    const parsed = input.format === "json" ? parseJsonCatalog(input.content) : parseCsvCatalog(input.content);
    if (!parsed.catalog) {
      return {
        dryRun: input.dryRun,
        applied: false,
        summary: { create: 0, update: 0, skip: 0 },
        items: [],
        collections: [],
        errors: parsed.errors,
      };
    }
    const catalog = parsed.catalog;

    return withTenant(this.database.connection, tenantId, async (tx) => {
      // One import at a time per store, so two uploads cannot interleave their SKU checks.
      const lockKey = `vendelier-catalog-import:${tenantId}`;
      await tx.$queryRaw`
        SELECT 1 AS locked FROM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${lockKey}, 0))
      `;
      const [existing, existingCollections] = await Promise.all([
        tx.product.findMany({
          where: { tenantId },
          select: {
            id: true,
            handle: true,
            name: true,
            description: true,
            sku: true,
            priceCents: true,
            stock: true,
            options: {
              orderBy: { position: "asc" },
              select: { name: true, values: { orderBy: { position: "asc" }, select: { value: true } } },
            },
            variants: {
              select: { id: true, title: true, sku: true, priceCents: true, stock: true, selectedOptions: true },
            },
          },
        }),
        loadCollections(tx, tenantId),
      ]);
      const plan = planImport(catalog, existing, existingCollections);
      const errors = [...plan.errors, ...await removedVariantsWithOrders(tx, tenantId, plan.products)]
        .sort((a, b) => a.row - b.row);
      const applied = errors.length === 0 && !input.dryRun;
      if (applied) {
        await setStockContext(tx, { reason: "import", actorId: userId, note: `Importación ${input.format.toUpperCase()}` });
        const productIds = new Map(existing.map(({ sku, id }) => [sku, id]));
        for (const item of plan.products) {
          productIds.set(item.product.sku, await applyProduct(tx, tenantId, item));
        }
        // New collections go after the existing ones, in file order; existing ones keep their place.
        let nextPosition = Math.max(-1, ...existingCollections.map(({ position }) => position)) + 1;
        for (const item of plan.collections) {
          await applyCollection(tx, tenantId, item, productIds, item.action === "create" ? nextPosition++ : 0);
        }
      }
      const count = (list: { action: string }[], action: string) => list.filter((item) => item.action === action).length;
      return {
        dryRun: input.dryRun,
        applied,
        summary: {
          create: count(plan.products, "create"),
          update: count(plan.products, "update"),
          skip: count(plan.products, "skip"),
        },
        items: plan.products.map(({ product, action }) => ({ row: product.row, sku: product.sku, name: product.name, action })),
        collections: plan.collections.map(({ collection, title, action }) => ({ handle: collection.handle, title, action })),
        errors,
      };
    }).catch((error: unknown) => {
      if (hasDatabaseError(error, "P2002")) {
        throw new ConflictException("The catalog changed while importing; review the file and try again.");
      }
      throw error;
    });
  }
}

async function loadCollections(tx: TenantTransaction, tenantId: string): Promise<ExistingCollection[]> {
  const collections = await tx.collection.findMany({
    where: { tenantId },
    select: {
      id: true,
      handle: true,
      title: true,
      description: true,
      position: true,
      products: { orderBy: [{ position: "asc" }, { productId: "asc" }], select: { product: { select: { sku: true } } } },
    },
  });
  return collections.map(({ products, ...collection }) => ({ ...collection, products: products.map(({ product }) => product.sku) }));
}

async function removedVariantsWithOrders(tx: TenantTransaction, tenantId: string, plan: PlannedProduct[]) {
  const removed = plan.flatMap((item) => item.removedVariantIds.map((id) => ({ id, item })));
  if (removed.length === 0) {
    return [];
  }
  const ordered = await tx.orderItem.findMany({
    where: { tenantId, variantId: { in: removed.map(({ id }) => id) } },
    distinct: ["variantId"],
    select: { variantId: true },
  });
  const blocked = new Set(ordered.map(({ variantId }) => variantId));
  return removed.filter(({ id }) => blocked.has(id)).map(({ id, item }): ImportError => {
    const sku = item.existing?.variants.find((variant) => variant.id === id)?.sku;
    return {
      row: item.product.row,
      field: "variants",
      message: `La variante ${sku} ya tiene pedidos y no se puede quitar; mantenla en el archivo.`,
    };
  });
}

async function applyProduct(tx: TenantTransaction, tenantId: string, planned: PlannedProduct): Promise<string> {
  const { product, action, existing, removedVariantIds, optionsChanged, handle } = planned;
  if (action === "skip" && existing) {
    return existing.id;
  }
  const base = {
    name: product.name,
    description: product.description,
    priceCents: product.priceCents,
    stock: product.stock,
    ...(handle ? { handle } : {}),
  };
  let productId: string;
  if (!existing) {
    // An empty handle lets the database derive a unique one from the name.
    ({ id: productId } = await tx.product.create({
      data: { ...base, handle: handle ?? "", sku: product.sku, tenantId },
      select: { id: true },
    }));
  } else {
    productId = existing.id;
    await tx.product.update({ where: { tenantId_id: { tenantId, id: productId } }, data: base });
  }

  if (optionsChanged) {
    await tx.productOption.deleteMany({ where: { tenantId, productId } });
    for (const [position, option] of product.options.entries()) {
      const { id: optionId } = await tx.productOption.create({
        data: { tenantId, productId, name: option.name, position },
        select: { id: true },
      });
      await tx.productOptionValue.createMany({
        data: option.values.map((value, valuePosition) => ({ tenantId, optionId, value, position: valuePosition })),
      });
    }
  }

  if (removedVariantIds.length > 0) {
    await tx.productVariant.deleteMany({ where: { tenantId, productId, id: { in: removedVariantIds } } });
  }
  const current = new Map((existing?.variants ?? []).map((variant) => [variant.sku, variant]));
  // Titles are unique per product: park renamed variants on a temporary title so swaps cannot collide.
  for (const variant of product.variants) {
    const before = current.get(variant.sku);
    if (before && before.title !== variant.title) {
      await tx.productVariant.update({
        where: { tenantId_id: { tenantId, id: before.id } },
        data: { title: `__import__${before.id}` },
      });
    }
  }
  for (const variant of product.variants) {
    const data = {
      title: variant.title,
      priceCents: variant.priceCents,
      stock: variant.stock,
      selectedOptions: variant.selectedOptions,
    };
    const before = current.get(variant.sku);
    if (before) {
      await tx.productVariant.update({ where: { tenantId_id: { tenantId, id: before.id } }, data });
    } else {
      await tx.productVariant.create({ data: { ...data, sku: variant.sku, tenantId, productId } });
    }
  }
  return productId;
}

async function applyCollection(
  tx: TenantTransaction,
  tenantId: string,
  { collection: { handle }, action, existing, title, description, members }: PlannedCollection,
  productIds: Map<string, string>,
  position: number,
) {
  if (action === "skip") {
    return;
  }
  let collectionId: string;
  if (!existing) {
    ({ id: collectionId } = await tx.collection.create({
      data: { tenantId, handle, title, description, position },
      select: { id: true },
    }));
  } else {
    collectionId = existing.id;
    await tx.collection.update({
      where: { tenantId_id: { tenantId, id: collectionId } },
      data: { title, description, updatedAt: new Date() },
    });
    await tx.collectionProduct.deleteMany({ where: { tenantId, collectionId } });
  }
  await tx.collectionProduct.createMany({
    data: members.map((sku, index) => ({ tenantId, collectionId, productId: productIds.get(sku)!, position: index })),
  });
}
