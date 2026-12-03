import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "./generated/client.js";

export function createDatabase(connectionString: string) {
  // The adapter sends UTC timestamps without an offset; forcing the session to UTC keeps them correct
  // when the PostgreSQL server runs in another time zone (e.g. a local install in UTC-6).
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, options: "-c timezone=UTC" }) });
}

/** Runs queries for a tenant whose identity has already been verified by the server. */
export function withTenant<T>(
  database: PrismaClient,
  tenantId: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
) {
  return database.$transaction(
    async (transaction) => {
      await transaction.$queryRaw`
        SELECT set_config('vendelier.tenant_id', ${tenantId}::uuid::text, true)
      `;
      return operation(transaction);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

export type TenantTransaction = Prisma.TransactionClient;

/** Database values of `stock_movement_reason`. */
export type StockReason = "initial" | "sale" | "return" | "restock" | "adjustment" | "damage" | "import";

export type StockContext = {
  reason: StockReason;
  /** Free text shown in the inventory history (max 500 characters). */
  note?: string | null;
  /** Order that caused the change. The foreign key is deferred, so the order may be inserted later in the transaction. */
  orderId?: string | null;
  /** User who made the change (session user). */
  actorId?: string | null;
};

/**
 * Labels every stock change made later in this transaction. Stock movements are written by
 * database triggers when `stock` changes on `products` or `product_variants`; this only sets
 * their reason, note, order and actor. It lasts until the transaction ends (call it again to
 * change it): new products are logged at commit, so the context must still be in place then.
 */
export async function setStockContext(transaction: Prisma.TransactionClient, context: StockContext) {
  await transaction.$queryRaw`
    SELECT
      set_config('vendelier.stock_reason', ${context.reason}::text, true),
      set_config('vendelier.stock_note', ${context.note ?? ""}::text, true),
      set_config('vendelier.stock_order_id', ${context.orderId ?? ""}::text, true),
      set_config('vendelier.actor_id', ${context.actorId ?? ""}::text, true)
  `;
}

export {
  findLoginAccount,
  findMemberTenant,
  findOwnerTenant,
  findPublishedTenant,
  getPlatformAuditLogs,
  getPlatformOverview,
  inviteTenantMember,
  listTenantMembers,
  registerOwner,
  removeTenantMember,
  setPlatformTenantStatus,
  updateTenantMemberRole,
  type MemberRole,
  type MemberTenantIdentity,
  type PlatformAuditEntry,
  type PlatformTenant,
  type TenantMember,
} from "./platform-access.js";
export {
  MembershipRole,
  OrderStatus,
  StockMovementReason,
  TenantStatus,
  ThemeRevisionState,
  ThemeScope,
} from "./generated/enums.js";
export type { Prisma, PrismaClient };
