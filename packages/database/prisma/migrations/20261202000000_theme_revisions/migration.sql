BEGIN;

CREATE TYPE "theme_revision_state" AS ENUM ('draft', 'published');

CREATE TABLE "theme_revisions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "theme_id" TEXT NOT NULL,
    "theme_version" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "state" "theme_revision_state" NOT NULL DEFAULT 'draft',
    "config" JSONB NOT NULL,
    "media_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "created_by" UUID,
    "restored_from_id" UUID,
    "published_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(3),
    CONSTRAINT "theme_revisions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "theme_revisions_number_positive" CHECK ("number" > 0),
    CONSTRAINT "theme_revisions_config_is_object" CHECK (jsonb_typeof("config") = 'object'),
    CONSTRAINT "theme_revisions_config_size" CHECK (octet_length("config"::text) <= 262144),
    CONSTRAINT "theme_revisions_published_has_date" CHECK (("state" = 'published') = ("published_at" IS NOT NULL))
);

CREATE TABLE "store_themes" (
    "tenant_id" UUID NOT NULL,
    "theme_id" TEXT NOT NULL,
    "theme_version" TEXT NOT NULL,
    "draft_revision_id" UUID NOT NULL,
    "published_revision_id" UUID,
    "draft_version" INTEGER NOT NULL DEFAULT 0,
    "revision_counter" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "store_themes_pkey" PRIMARY KEY ("tenant_id"),
    CONSTRAINT "store_themes_counters_nonnegative" CHECK ("draft_version" >= 0 AND "revision_counter" >= 0)
);

CREATE INDEX "store_themes_tenant_id_draft_revision_id_idx" ON "store_themes"("tenant_id", "draft_revision_id");
CREATE INDEX "store_themes_tenant_id_published_revision_id_idx" ON "store_themes"("tenant_id", "published_revision_id");
CREATE INDEX "theme_revisions_tenant_id_state_number_idx" ON "theme_revisions"("tenant_id", "state", "number");
CREATE INDEX "theme_revisions_tenant_id_created_by_idx" ON "theme_revisions"("tenant_id", "created_by");
CREATE INDEX "theme_revisions_tenant_id_published_by_idx" ON "theme_revisions"("tenant_id", "published_by");
CREATE INDEX "theme_revisions_tenant_id_restored_from_id_idx" ON "theme_revisions"("tenant_id", "restored_from_id");
CREATE UNIQUE INDEX "theme_revisions_tenant_id_id_key" ON "theme_revisions"("tenant_id", "id");
CREATE UNIQUE INDEX "theme_revisions_tenant_id_number_key" ON "theme_revisions"("tenant_id", "number");

ALTER TABLE "theme_revisions" ADD CONSTRAINT "theme_revisions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "theme_revisions" ADD CONSTRAINT "theme_revisions_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "theme_revisions" ADD CONSTRAINT "theme_revisions_tenant_id_published_by_fkey" FOREIGN KEY ("tenant_id", "published_by") REFERENCES "memberships"("tenant_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "theme_revisions" ADD CONSTRAINT "theme_revisions_tenant_id_restored_from_id_fkey" FOREIGN KEY ("tenant_id", "restored_from_id") REFERENCES "theme_revisions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "store_themes" ADD CONSTRAINT "store_themes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "store_themes" ADD CONSTRAINT "store_themes_tenant_id_draft_revision_id_fkey" FOREIGN KEY ("tenant_id", "draft_revision_id") REFERENCES "theme_revisions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "store_themes" ADD CONSTRAINT "store_themes_tenant_id_published_revision_id_fkey" FOREIGN KEY ("tenant_id", "published_revision_id") REFERENCES "theme_revisions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A published revision never changes, and a draft may only change its content or become published.
CREATE FUNCTION public.vendelier_guard_theme_revision()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF OLD."state" = 'published' THEN
        RAISE EXCEPTION 'Published theme revisions are immutable.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."id" <> OLD."id"
        OR NEW."tenant_id" <> OLD."tenant_id"
        OR NEW."theme_id" <> OLD."theme_id"
        OR NEW."number" <> OLD."number"
        OR NEW."created_at" <> OLD."created_at"
        OR NEW."created_by" IS DISTINCT FROM OLD."created_by"
        OR NEW."restored_from_id" IS DISTINCT FROM OLD."restored_from_id" THEN
        RAISE EXCEPTION 'Theme revision identity cannot change.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "theme_revisions_guard"
    BEFORE UPDATE ON "theme_revisions"
    FOR EACH ROW EXECUTE FUNCTION public.vendelier_guard_theme_revision();

ALTER TABLE "theme_revisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "store_themes" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_context" ON "theme_revisions"
    TO vendelier_app
    USING ("tenant_id" = NULLIF(current_setting('vendelier.tenant_id', true), '')::uuid)
    WITH CHECK ("tenant_id" = NULLIF(current_setting('vendelier.tenant_id', true), '')::uuid);

CREATE POLICY "tenant_context" ON "store_themes"
    TO vendelier_app
    USING ("tenant_id" = NULLIF(current_setting('vendelier.tenant_id', true), '')::uuid)
    WITH CHECK ("tenant_id" = NULLIF(current_setting('vendelier.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT ON "theme_revisions", "store_themes" TO vendelier_app;
GRANT UPDATE ("config", "media_ids", "theme_version", "state", "published_by", "published_at", "updated_at")
    ON "theme_revisions" TO vendelier_app;
GRANT UPDATE ("theme_version", "draft_revision_id", "published_revision_id", "draft_version", "revision_counter", "updated_at")
    ON "store_themes" TO vendelier_app;

COMMIT;
