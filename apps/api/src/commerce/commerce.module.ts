import { Module } from "@nestjs/common";
import { MediaStorageService } from "../media/media-storage.service.js";
import { AppearanceController } from "./appearance.controller.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { CatalogImportController } from "./catalog-import.controller.js";
import { DatabaseService } from "./database.service.js";
import { PlatformController } from "./platform.controller.js";
import { RateLimitGuard } from "./rate-limit.js";
import { StoreController } from "./store.controller.js";
import { StudioMediaController } from "./studio-media.controller.js";
import { StudioController } from "./studio.controller.js";
import { TeamController } from "./team.controller.js";
import { ThemeEditorController } from "./theme-editor.controller.js";

@Module({
  controllers: [
    AuthController,
    StudioController,
    CatalogImportController,
    TeamController,
    AppearanceController,
    ThemeEditorController,
    StudioMediaController,
    StoreController,
    PlatformController,
  ],
  providers: [RateLimitGuard, AuthService, DatabaseService, MediaStorageService],
})
export class CommerceModule {}
