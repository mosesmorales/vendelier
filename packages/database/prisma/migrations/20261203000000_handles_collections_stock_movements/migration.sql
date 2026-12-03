BEGIN;

-- ===========================================================================
-- 1. products.handle: slug estable para la URL /tiendas/<slug>/p/<handle>.
--    Único por tienda. Si se inserta vacío, un trigger lo deriva del nombre
--    (con sufijo -2, -3… si choca), así el código que aún no lo envía sigue
--    funcionando. Cambiar el nombre NO cambia el handle.
-- ===========================================================================
CREATE FUNCTION public.vendelier_slugify(input TEXT)
RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT left(
        btrim(
            regexp_replace(
                lower(translate(COALESCE(input, ''), 'áàäâãåéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÅÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ', 'aaaaaaeeeeiiiiooooouuuuncaaaaaaeeeeiiiiooooouuuunc')),
                '[^a-z0-9]+', '-', 'g'
            ),
            '-'
        ),
        100
    );
$$;

ALTER TABLE "products" ADD COLUMN "handle" TEXT NOT NULL DEFAULT '';

-- Backfill: slug del nombre; los duplicados dentro de la tienda reciben -2, -3… por orden de SKU.
WITH ranked AS (
    SELECT
        id,
        tenant_id,
        COALESCE(NULLIF(public.vendelier_slugify(name), ''), NULLIF(public.vendelier_slugify(sku), ''), 'producto') AS base,
        row_number() OVER (
            PARTITION BY tenant_id, COALESCE(NULLIF(public.vendelier_slugify(name), ''), NULLIF(public.vendelier_slugify(sku), ''), 'producto')
            ORDER BY sku, id
        ) AS n
    FROM "products"
)
UPDATE "products" AS p
SET "handle" = CASE WHEN ranked.n = 1 THEN ranked.base ELSE ranked.base || '-' || ranked.n END
FROM ranked
WHERE p.id = ranked.id;

ALTER TABLE "products"
    ADD CONSTRAINT "products_handle_format"
    CHECK ("handle" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("handle") <= 120);

CREATE UNIQUE INDEX "products_tenant_id_handle_key" ON "products"("tenant_id", "handle");

-- SECURITY INVOKER a propósito: la búsqueda de colisiones corre bajo RLS y solo ve la tienda actual.
CREATE FUNCTION public.vendelier_products_default_handle()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    base TEXT;
    candidate TEXT;
    suffix INTEGER := 1;
BEGIN
    IF NEW.handle IS NOT NULL AND btrim(NEW.handle) <> '' THEN
        RETURN NEW;
    END IF;
    base := COALESCE(NULLIF(public.vendelier_slugify(NEW.name), ''), NULLIF(public.vendelier_slugify(NEW.sku), ''), 'producto');
    candidate := base;
    WHILE EXISTS (
        SELECT 1 FROM public.products AS p
        WHERE p.tenant_id = NEW.tenant_id AND p.handle = candidate AND p.id <> NEW.id
    ) LOOP
        suffix := suffix + 1;
        candidate := base || '-' || suffix;
    END LOOP;
    NEW.handle := candidate;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "products_default_handle"
    BEFORE INSERT OR UPDATE OF "handle" ON "products"
    FOR EACH ROW EXECUTE FUNCTION public.vendelier_products_default_handle();

REVOKE ALL ON FUNCTION public.vendelier_products_default_handle() FROM PUBLIC;
GRANT UPDATE ("handle") ON "products" TO vendelier_app;

-- ===========================================================================
-- 2. Colecciones (categorías y colecciones son el mismo concepto: agrupación
--    manual y ordenada de productos).
-- ===========================================================================
CREATE TABLE "collections" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "handle" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL DEFAULT 0,
    "image_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "collections_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "collections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "collections_tenant_id_image_id_fkey" FOREIGN KEY ("tenant_id", "image_id") REFERENCES "media_assets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "collections_handle_format" CHECK ("handle" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("handle") <= 120),
    CONSTRAINT "collections_title_not_blank" CHECK (btrim("title") <> '' AND char_length("title") <= 120),
    CONSTRAINT "collections_description_length" CHECK (char_length("description") <= 2000),
    CONSTRAINT "collections_position_nonnegative" CHECK ("position" >= 0)
);
CREATE UNIQUE INDEX "collections_tenant_id_id_key" ON "collections"("tenant_id", "id");
CREATE UNIQUE INDEX "collections_tenant_id_handle_key" ON "collections"("tenant_id", "handle");
CREATE INDEX "collections_tenant_id_position_idx" ON "collections"("tenant_id", "position");
CREATE INDEX "collections_tenant_id_image_id_idx" ON "collections"("tenant_id", "image_id");

CREATE TABLE "collection_products" (
    "tenant_id" UUID NOT NULL,
    "collection_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "collection_products_pkey" PRIMARY KEY ("tenant_id", "collection_id", "product_id"),
    CONSTRAINT "collection_products_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "collection_products_tenant_id_collection_id_fkey" FOREIGN KEY ("tenant_id", "collection_id") REFERENCES "collections"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "collection_products_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "collection_products_position_nonnegative" CHECK ("position" >= 0)
);
CREATE INDEX "collection_products_tenant_id_collection_id_position_idx" ON "collection_products"("tenant_id", "collection_id", "position");
CREATE INDEX "collection_products_tenant_id_product_id_idx" ON "collection_products"("tenant_id", "product_id");

ALTER TABLE "collections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "collection_products" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_context" ON "collections"
    TO vendelier_app
    USING ("tenant_id" = NULLIF(current_setting('vendelier.tenant_id', true), '')::uuid)
    WITH CHECK ("tenant_id" = NULLIF(current_setting('vendelier.tenant_id', true), '')::uuid);

CREATE POLICY "tenant_context" ON "collection_products"
    TO vendelier_app
    USING ("tenant_id" = NULLIF(current_setting('vendelier.tenant_id', true), '')::uuid)
    WITH CHECK ("tenant_id" = NULLIF(current_setting('vendelier.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, DELETE ON "collections", "collection_products" TO vendelier_app;
GRANT UPDATE ("handle", "title", "description", "position", "image_id", "updated_at") ON "collections" TO vendelier_app;
GRANT UPDATE ("position") ON "collection_products" TO vendelier_app;

-- ===========================================================================
-- 3. Movimientos de inventario. Bitácora de solo anexado escrita por triggers:
--    cualquier cambio de stock (checkout, Studio, importación, seed) deja un
--    movimiento con su motivo, sin depender de que el código lo recuerde.
--
--    Contexto opcional por transacción (set_config(..., true), ver
--    withStockContext en @vendelier/database):
--      vendelier.stock_reason    initial | sale | return | restock | adjustment | damage | import
--      vendelier.stock_note      texto libre (máx. 500)
--      vendelier.stock_order_id  UUID del pedido (FK diferida: puede crearse después)
--      vendelier.actor_id        UUID del usuario que hizo el cambio
--    Sin motivo: 'initial' al crear, 'adjustment' al modificar.
--
--    Unidad de inventario: la variante; el producto solo si no tiene variantes.
-- ===========================================================================
CREATE TYPE "stock_movement_reason" AS ENUM ('initial', 'sale', 'return', 'restock', 'adjustment', 'damage', 'import');

CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID,
    "delta" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "reason" "stock_movement_reason" NOT NULL,
    "note" TEXT,
    "order_id" UUID,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_movements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "stock_movements_tenant_id_product_id_fkey" FOREIGN KEY ("tenant_id", "product_id") REFERENCES "products"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "stock_movements_tenant_id_product_id_variant_id_fkey" FOREIGN KEY ("tenant_id", "product_id", "variant_id") REFERENCES "product_variants"("tenant_id", "product_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    -- Diferida: el checkout descuenta stock antes de insertar el pedido.
    CONSTRAINT "stock_movements_tenant_id_order_id_fkey" FOREIGN KEY ("tenant_id", "order_id") REFERENCES "orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT "stock_movements_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "stock_movements_delta_not_zero" CHECK ("delta" <> 0),
    CONSTRAINT "stock_movements_balance_nonnegative" CHECK ("balance_after" >= 0),
    CONSTRAINT "stock_movements_note_length" CHECK ("note" IS NULL OR char_length("note") <= 500)
);
CREATE UNIQUE INDEX "stock_movements_tenant_id_id_key" ON "stock_movements"("tenant_id", "id");
CREATE INDEX "stock_movements_tenant_id_product_id_created_at_idx" ON "stock_movements"("tenant_id", "product_id", "created_at");
CREATE INDEX "stock_movements_tenant_id_product_id_variant_id_created_at_idx" ON "stock_movements"("tenant_id", "product_id", "variant_id", "created_at");
CREATE INDEX "stock_movements_tenant_id_order_id_idx" ON "stock_movements"("tenant_id", "order_id");
CREATE INDEX "stock_movements_actor_id_idx" ON "stock_movements"("actor_id");

ALTER TABLE "stock_movements" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_context" ON "stock_movements"
    TO vendelier_app
    USING ("tenant_id" = NULLIF(current_setting('vendelier.tenant_id', true), '')::uuid);

-- La aplicación solo lee: las filas las escriben los triggers (SECURITY DEFINER).
GRANT SELECT ON "stock_movements" TO vendelier_app;

CREATE FUNCTION public.vendelier_stock_movements_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'stock_movements is append-only (UPDATE rejected)' USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER "stock_movements_no_update"
    BEFORE UPDATE ON "stock_movements"
    FOR EACH ROW EXECUTE FUNCTION public.vendelier_stock_movements_immutable();
REVOKE ALL ON FUNCTION public.vendelier_stock_movements_immutable() FROM PUBLIC;

-- Inserta un movimiento con el contexto de la transacción. tenant_id sale de la fila
-- que ya pasó RLS, nunca del contexto.
CREATE FUNCTION public.vendelier_record_stock_movement(
    target_tenant UUID,
    target_product UUID,
    target_variant UUID,
    movement_delta INTEGER,
    movement_balance INTEGER,
    default_reason public.stock_movement_reason
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO public.stock_movements
        (id, tenant_id, product_id, variant_id, delta, balance_after, reason, note, order_id, actor_id, created_at)
    VALUES (
        gen_random_uuid(),
        target_tenant,
        target_product,
        target_variant,
        movement_delta,
        movement_balance,
        COALESCE(NULLIF(current_setting('vendelier.stock_reason', true), '')::public.stock_movement_reason, default_reason),
        NULLIF(current_setting('vendelier.stock_note', true), ''),
        NULLIF(current_setting('vendelier.stock_order_id', true), '')::uuid,
        NULLIF(current_setting('vendelier.actor_id', true), '')::uuid,
        clock_timestamp()
    );
END;
$$;
REVOKE ALL ON FUNCTION public.vendelier_record_stock_movement(UUID, UUID, UUID, INTEGER, INTEGER, public.stock_movement_reason) FROM PUBLIC;

-- Variantes: cada alta o cambio de stock es un movimiento inmediato.
CREATE FUNCTION public.vendelier_log_variant_stock()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    change INTEGER := NEW.stock - CASE WHEN TG_OP = 'INSERT' THEN 0 ELSE OLD.stock END;
BEGIN
    IF change <> 0 THEN
        PERFORM public.vendelier_record_stock_movement(
            NEW.tenant_id, NEW.product_id, NEW.id, change, NEW.stock,
            CASE WHEN TG_OP = 'INSERT' THEN 'initial' ELSE 'adjustment' END::public.stock_movement_reason
        );
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER "product_variants_log_stock"
    AFTER INSERT OR UPDATE OF "stock" ON "product_variants"
    FOR EACH ROW EXECUTE FUNCTION public.vendelier_log_variant_stock();

-- Productos sin variantes: los cambios se registran al momento. Con variantes,
-- el stock del producto es derivado y no se registra (lo registran las variantes).
CREATE FUNCTION public.vendelier_log_product_stock()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW.stock <> OLD.stock AND NOT EXISTS (
        SELECT 1 FROM public.product_variants AS v WHERE v.tenant_id = NEW.tenant_id AND v.product_id = NEW.id
    ) THEN
        PERFORM public.vendelier_record_stock_movement(NEW.tenant_id, NEW.id, NULL, NEW.stock - OLD.stock, NEW.stock, 'adjustment');
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER "products_log_stock"
    AFTER UPDATE OF "stock" ON "products"
    FOR EACH ROW EXECUTE FUNCTION public.vendelier_log_product_stock();

-- Alta de producto: se decide al confirmar, cuando ya se sabe si se crearon variantes
-- en la misma transacción (Studio y seed crean el producto antes que sus variantes).
CREATE FUNCTION public.vendelier_log_new_product_stock()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW.stock > 0
        AND EXISTS (SELECT 1 FROM public.products AS p WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.id)
        AND NOT EXISTS (SELECT 1 FROM public.product_variants AS v WHERE v.tenant_id = NEW.tenant_id AND v.product_id = NEW.id)
    THEN
        PERFORM public.vendelier_record_stock_movement(NEW.tenant_id, NEW.id, NULL, NEW.stock, NEW.stock, 'initial');
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "products_log_new_stock"
    AFTER INSERT ON "products"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.vendelier_log_new_product_stock();

-- Regla de ADR 0003: con variantes, products.stock = suma de variantes. Al confirmar la
-- transacción se recalcula (no se rechaza) para no romper flujos que ya lo mantienen a mano.
CREATE FUNCTION public.vendelier_sync_product_stock()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    target_tenant UUID := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
    target_product UUID;
    variant_total BIGINT;
BEGIN
    IF TG_TABLE_NAME = 'products' THEN
        target_product := NEW.id;
    ELSIF TG_OP = 'DELETE' THEN
        target_product := OLD.product_id;
    ELSE
        target_product := NEW.product_id;
    END IF;

    SELECT sum(v.stock) INTO variant_total
    FROM public.product_variants AS v
    WHERE v.tenant_id = target_tenant AND v.product_id = target_product;

    IF variant_total IS NOT NULL THEN
        UPDATE public.products AS p
        SET stock = variant_total
        WHERE p.tenant_id = target_tenant AND p.id = target_product AND p.stock IS DISTINCT FROM variant_total;
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "product_variants_sync_product_stock"
    AFTER INSERT OR UPDATE OR DELETE ON "product_variants"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.vendelier_sync_product_stock();
CREATE CONSTRAINT TRIGGER "products_sync_stock"
    AFTER INSERT OR UPDATE OF "stock" ON "products"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.vendelier_sync_product_stock();

REVOKE ALL ON FUNCTION public.vendelier_log_variant_stock() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vendelier_log_product_stock() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vendelier_log_new_product_stock() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vendelier_sync_product_stock() FROM PUBLIC;

-- Saldo de apertura para el catálogo existente (una fila por variante o producto sin variantes).
INSERT INTO "stock_movements" (id, tenant_id, product_id, variant_id, delta, balance_after, reason, note, created_at)
SELECT gen_random_uuid(), v.tenant_id, v.product_id, v.id, v.stock, v.stock, 'initial', 'Saldo de apertura', CURRENT_TIMESTAMP
FROM "product_variants" AS v
WHERE v.stock > 0;

INSERT INTO "stock_movements" (id, tenant_id, product_id, variant_id, delta, balance_after, reason, note, created_at)
SELECT gen_random_uuid(), p.tenant_id, p.id, NULL, p.stock, p.stock, 'initial', 'Saldo de apertura', CURRENT_TIMESTAMP
FROM "products" AS p
WHERE p.stock > 0
  AND NOT EXISTS (SELECT 1 FROM "product_variants" AS v WHERE v.tenant_id = p.tenant_id AND v.product_id = p.id);

COMMIT;
