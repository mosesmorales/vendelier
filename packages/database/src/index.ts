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
export { MembershipRole, OrderStatus, TenantStatus, ThemeRevisionState, ThemeScope } from "./generated/enums.js";
export type { Prisma, PrismaClient };
