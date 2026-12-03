import { Body, ConflictException, Controller, Header, Headers, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { type TenantTransaction, withTenant } from "@vendelier/database";
import { AuthService } from "./auth.service.js";
import {
  type ImportError,
  type ImportProduct,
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
   * has an error nothing is written. Products are matched by SKU, so importing the same file twice is a no-op.
   */
  @Post("import")
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  async import(@Headers("cookie") cookie: string | undefined, @Body() input: CatalogImportDto) {
    const { tenantId } = await this.auth.requireSession(cookie, ["owner", "admin", "catalog"]);
    const parsed = input.format === "json" ? parseJsonCatalog(input.content) : parseCsvCatalog(input.content);

    return withTenant(this.database.connection, tenantId, async (tx) => {
      // One import at a time per store, so two uploads cannot interleave their SKU checks.
      const lockKey = `vendelier-catalog-import:${tenantId}`;
      await tx.$queryRaw`
        SELECT 1 AS locked FROM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(${lockKey}, 0))
      `;
      const existing = await tx.product.findMany({
        where: { tenantId },
        select: {
          id: true,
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
      });
      const { plan, errors: planErrors } = planImport(parsed.products, existing);
      const errors = [...parsed.errors, ...planErrors, ...await removedVariantsWithOrders(tx, tenantId, plan)]
        .sort((a, b) => a.row - b.row);
      const applied = errors.length === 0 && !input.dryRun;
      if (applied) {
        for (const item of plan) {
          await applyProduct(tx, tenantId, item);
        }
      }
      return {
        dryRun: input.dryRun,
        applied,
        summary: {
          create: plan.filter(({ action }) => action === "create").length,
          update: plan.filter(({ action }) => action === "update").length,
          skip: plan.filter(({ action }) => action === "skip").length,
        },
        items: plan.map(({ product, action }) => ({ row: product.row, sku: product.sku, name: product.name, action })),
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
      message: `The variant ${sku} already has orders and cannot be removed; keep it in the file.`,
    };
  });
}

async function applyProduct(tx: TenantTransaction, tenantId: string, { product, action, existing, removedVariantIds, optionsChanged }: PlannedProduct) {
  if (action === "skip") {
    return;
  }
  const base = {
    name: product.name,
    description: product.description,
    priceCents: product.priceCents,
    stock: product.stock,
  };
  let productId: string;
  if (action === "create" || !existing) {
    ({ id: productId } = await tx.product.create({
      data: { ...base, sku: product.sku, tenantId },
      select: { id: true },
    }));
  } else {
    productId = existing.id;
    await tx.product.update({ where: { tenantId_id: { tenantId, id: productId } }, data: base });
  }

  if (optionsChanged) {
    await tx.productOption.deleteMany({ where: { tenantId, productId } });
    await createOptions(tx, tenantId, productId, product);
  }

  if (removedVariantIds.length > 0) {
    await tx.productVariant.deleteMany({ where: { tenantId, productId, id: { in: removedVariantIds } } });
  }
  const current = new Map((existing?.variants ?? []).map((variant) => [variant.sku, variant]));
  const renamed = product.variants.filter((variant) => {
    const before = current.get(variant.sku);
    return before && before.title !== variant.title;
  });
  // Titles are unique per product: park renamed variants on a temporary title so swaps cannot collide.
  for (const variant of renamed) {
    const { id } = current.get(variant.sku)!;
    await tx.productVariant.update({ where: { tenantId_id: { tenantId, id } }, data: { title: `__import__${id}` } });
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
}

async function createOptions(tx: TenantTransaction, tenantId: string, productId: string, product: ImportProduct) {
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
