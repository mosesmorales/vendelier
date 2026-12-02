import type { ServerResponse } from "node:http";
import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from "@nestjs/common";
import { ApiCookieAuth, ApiProduces, ApiProperty, ApiQuery, ApiTags } from "@nestjs/swagger";
import { ThemeScope, withTenant } from "@vendelier/database";
import { getThemeDescriptor } from "@vendelier/theme-engine";
import { IsDefined, IsInt, IsObject, Max, Min } from "class-validator";
import { normalizeAppearance } from "./appearance.js";
import { renderTenantPage, respondWithAtelier, type AtelierTemplate } from "./atelier-response.js";
import { AuthService } from "./auth.service.js";
import { DatabaseService } from "./database.service.js";
import { MAX_DATABASE_INT } from "./dto.js";
import { publishDraft, readEditorState, restoreRevision, saveDraft } from "./theme-revisions.js";

const templateNames = { index: "index", product: "product" } as const;
const editorRoles = ["owner", "admin", "catalog"] as const;

class ThemeVersionDto {
  @ApiProperty({ minimum: 0, maximum: MAX_DATABASE_INT - 1, description: "Draft version read from the editor state." })
  @IsInt()
  @Min(0)
  @Max(MAX_DATABASE_INT - 1)
  version!: number;
}

class SaveThemeDraftDto extends ThemeVersionDto {
  @ApiProperty({ type: Object, description: "Theme configuration: global settings, sections and order per template and group." })
  @IsDefined()
  @IsObject()
  config!: Record<string, unknown>;
}

@ApiTags("Studio theme editor")
@ApiCookieAuth()
@Controller("studio/theme")
export class ThemeEditorController {
  constructor(private readonly auth: AuthService, private readonly database: DatabaseService) {}

  /** Theme schemas plus the tenant's draft, published revision and publication history. */
  @Get()
  @Header("Cache-Control", "no-store")
  async state(@Headers("cookie") cookie: string | undefined) {
    const { tenantId, userId } = await this.auth.requireSession(cookie);
    const state = await withTenant(this.database.connection, tenantId, (tx) => readEditorState(tx, tenantId, userId));
    return { descriptor: getThemeDescriptor(), ...state };
  }

  @Put("draft")
  @Header("Cache-Control", "no-store")
  async save(@Headers("cookie") cookie: string | undefined, @Body() input: SaveThemeDraftDto) {
    const { tenantId, userId } = await this.auth.requireSession(cookie, editorRoles);
    return withTenant(this.database.connection, tenantId, async (tx) => {
      await saveDraft(tx, tenantId, userId, input.version, input.config);
      return readEditorState(tx, tenantId, userId);
    });
  }

  @Post("publish")
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  async publish(@Headers("cookie") cookie: string | undefined, @Body() input: ThemeVersionDto) {
    const { tenantId, userId } = await this.auth.requireSession(cookie, editorRoles);
    return withTenant(this.database.connection, tenantId, async (tx) => {
      await publishDraft(tx, tenantId, userId, input.version);
      return readEditorState(tx, tenantId, userId);
    });
  }

  @Post("revisions/:id/restore")
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  async restore(
    @Headers("cookie") cookie: string | undefined,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() input: ThemeVersionDto,
  ) {
    const { tenantId, userId } = await this.auth.requireSession(cookie, ["owner", "admin"]);
    return withTenant(this.database.connection, tenantId, async (tx) => {
      await restoreRevision(tx, tenantId, userId, input.version, id.toLowerCase());
      return readEditorState(tx, tenantId, userId);
    });
  }

  /**
   * Renders the saved draft with the same renderer as the storefront. The editor reloads it after each save.
   * Appearance (colors, logo, banner) comes from the storefront draft, like the legacy preview.
   */
  @Get("preview")
  @ApiProduces("text/html")
  @ApiQuery({ name: "template", enum: templateNames, required: false })
  @ApiQuery({ name: "productId", required: false })
  async preview(
    @Headers("cookie") cookie: string | undefined,
    @Query("template", new ParseEnumPipe(templateNames, { optional: true })) template: AtelierTemplate | undefined,
    @Query("productId") productId: string | undefined,
    @Res({ passthrough: true }) response: ServerResponse,
  ) {
    const { tenantId, userId, session } = await this.auth.requireSession(cookie);
    const page = await withTenant(this.database.connection, tenantId, async (tx) => {
      const settings = await tx.tenantThemeSettings.findUnique({
        where: { tenantId_scope: { tenantId, scope: ThemeScope.STOREFRONT } },
        select: { draftJson: true },
      });
      const state = await readEditorState(tx, tenantId, userId);
      return renderTenantPage(tx, { id: tenantId, slug: session.tenant.slug }, {
        template: template ?? "index",
        ...(productId ? { productId } : {}),
        theme: normalizeAppearance(settings?.draftJson, session.tenant.name),
        config: state.draft.config,
        preview: true,
      });
    });
    return respondWithAtelier(response, page);
  }
}

