import { Body, Controller, Get, Header, Headers, NotFoundException, Param, Patch, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { getPlatformAuditLogs, getPlatformOverview, setPlatformTenantStatus } from "@vendelier/database";
import { DatabaseService } from "./database.service.js";
import { AuditLogsQueryDto, isTenantSlug, ListTenantsQueryDto, UpdateTenantStatusDto } from "./dto.js";
import { requireDemoAdmin } from "./security.js";

const PLATFORM_ACTOR = "demo-admin";

@ApiTags("Platform")
@ApiBearerAuth()
@Controller("platform")
export class PlatformController {
  constructor(private readonly database: DatabaseService) {}

  @Get("overview")
  @Header("Cache-Control", "no-store")
  overview(@Headers("authorization") authorization: string | undefined) {
    requireDemoAdmin(authorization);
    return getPlatformOverview(this.database.connection);
  }

  /** Lists every store on the platform, optionally filtered by status or by name/slug. */
  @Get("tenants")
  @Header("Cache-Control", "no-store")
  async listTenants(
    @Headers("authorization") authorization: string | undefined,
    @Query() query: ListTenantsQueryDto,
  ) {
    requireDemoAdmin(authorization);
    const { tenants } = await getPlatformOverview(this.database.connection);
    const search = query.q?.toLowerCase();
    return tenants.filter((tenant) =>
      (!query.status || tenant.status === query.status) &&
      (!search || tenant.slug.includes(search) || tenant.name.toLowerCase().includes(search)),
    );
  }

  /** Most recent platform-admin actions, newest first. */
  @Get("audit-logs")
  @Header("Cache-Control", "no-store")
  auditLogs(
    @Headers("authorization") authorization: string | undefined,
    @Query() query: AuditLogsQueryDto,
  ) {
    requireDemoAdmin(authorization);
    return getPlatformAuditLogs(this.database.connection, query.limit);
  }

  /**
   * Suspends or reactivates a store. The tenant is addressed by its slug, its public identifier;
   * every change is recorded in the platform audit log.
   */
  @Patch("tenants/:slug")
  updateTenant(
    @Headers("authorization") authorization: string | undefined,
    @Param("slug") slug: string,
    @Body() input: UpdateTenantStatusDto,
  ) {
    return this.changeStatus(authorization, slug, input);
  }

  /** Kept for existing clients; equivalent to `PATCH /platform/tenants/:slug`. */
  @Patch("tenants/:slug/status")
  updateTenantStatus(
    @Headers("authorization") authorization: string | undefined,
    @Param("slug") slug: string,
    @Body() input: UpdateTenantStatusDto,
  ) {
    return this.changeStatus(authorization, slug, input);
  }

  private async changeStatus(authorization: string | undefined, slug: string, input: UpdateTenantStatusDto) {
    requireDemoAdmin(authorization);
    if (!isTenantSlug(slug)) {
      throw new NotFoundException("Tenant not found.");
    }
    const tenant = await setPlatformTenantStatus(this.database.connection, {
      slug,
      status: input.status,
      actor: PLATFORM_ACTOR,
      reason: input.reason,
    });
    if (!tenant) {
      throw new NotFoundException("Tenant not found.");
    }
    return tenant;
  }
}
