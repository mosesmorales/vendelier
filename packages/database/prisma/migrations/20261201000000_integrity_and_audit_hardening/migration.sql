BEGIN;

-- ---------------------------------------------------------------------------
-- Variantes: una línea de pedido solo puede apuntar a una variante del MISMO
-- producto (antes bastaba con que fuera del mismo tenant).
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX "product_variants_tenant_id_product_id_id_key"
    ON "product_variants"("tenant_id", "product_id", "id");

ALTER TABLE "order_items" DROP CONSTRAINT "order_items_tenant_id_variant_id_fkey";
ALTER TABLE "order_items"
    ADD CONSTRAINT "order_items_tenant_id_product_id_variant_id_fkey"
    FOREIGN KEY ("tenant_id", "product_id", "variant_id")
    REFERENCES "product_variants"("tenant_id", "product_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Catálogo con opciones/variantes: valores mínimos de sanidad.
-- ---------------------------------------------------------------------------
ALTER TABLE "product_options"
    ADD CONSTRAINT "product_options_name_not_blank" CHECK (btrim("name") <> ''),
    ADD CONSTRAINT "product_options_position_nonnegative" CHECK ("position" >= 0);

ALTER TABLE "product_option_values"
    ADD CONSTRAINT "product_option_values_value_not_blank" CHECK (btrim("value") <> ''),
    ADD CONSTRAINT "product_option_values_position_nonnegative" CHECK ("position" >= 0);

ALTER TABLE "product_variants"
    ADD CONSTRAINT "product_variants_title_not_blank" CHECK (btrim("title") <> ''),
    ADD CONSTRAINT "product_variants_sku_not_blank" CHECK (btrim("sku") <> ''),
    ADD CONSTRAINT "product_variants_selected_options_object" CHECK (jsonb_typeof("selected_options") = 'object');

-- ---------------------------------------------------------------------------
-- Auditoría de plataforma: solo se escribe y se lee mediante las funciones
-- SECURITY DEFINER; la tabla es de solo anexado.
-- ---------------------------------------------------------------------------
ALTER TABLE "platform_audit_logs"
    ADD CONSTRAINT "platform_audit_logs_actor_not_blank" CHECK (btrim("actor") <> ''),
    ADD CONSTRAINT "platform_audit_logs_action_format" CHECK ("action" ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
    ADD CONSTRAINT "platform_audit_logs_details_object" CHECK (jsonb_typeof("details") = 'object');

DROP INDEX "platform_audit_logs_target_tenant_id_idx";
CREATE INDEX "platform_audit_logs_target_tenant_id_created_at_idx"
    ON "platform_audit_logs"("target_tenant_id", "created_at");

-- Defensa en profundidad: RLS sin políticas deniega todo a vendelier_app aunque
-- alguien le otorgue privilegios por error. El propietario (vendelier_migrator,
-- que define las funciones SECURITY DEFINER) no queda sujeto a RLS.
ALTER TABLE "platform_audit_logs" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "platform_audit_logs" FROM PUBLIC, vendelier_app;

CREATE FUNCTION public.vendelier_audit_log_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    -- Mantenimiento explícito (p. ej. limpiar tenants de pruebas): la transacción
    -- debe activar vendelier.audit_maintenance. Los UPDATE nunca se permiten.
    IF TG_OP = 'DELETE' AND COALESCE(current_setting('vendelier.audit_maintenance', true), '') = 'on' THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'platform_audit_logs is append-only (% rejected)', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "platform_audit_logs_no_update_delete"
    BEFORE UPDATE OR DELETE ON "platform_audit_logs"
    FOR EACH ROW EXECUTE FUNCTION public.vendelier_audit_log_immutable();

CREATE TRIGGER "platform_audit_logs_no_truncate"
    BEFORE TRUNCATE ON "platform_audit_logs"
    FOR EACH STATEMENT EXECUTE FUNCTION public.vendelier_audit_log_immutable();

REVOKE ALL ON FUNCTION public.vendelier_audit_log_immutable() FROM PUBLIC;

COMMIT;
