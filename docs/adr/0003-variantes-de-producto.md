# ADR 0003: Variantes de producto con opciones y stock por variante

- Estado: Aceptada
- Fecha: 2026-12-02 (documenta lo implementado en `main`, migración `20261124030000_variants_and_platform_control`)

## Contexto

El plan exige que los atributos varíen por industria: las tallas no son obligatorias, y muebles o cosmética no deben forzarse a un selector de tallas. El Storefront necesita elegir una variante antes de agregar al carrito y el servidor debe validar precio y stock por variante.

## Decisión

Tres tablas con `tenant_id`, RLS (`tenant_context`) y claves compuestas (ver [ADR 0002](0002-aislamiento-multiempresa-rls.md)):

| Tabla | Contenido | Restricciones clave |
| --- | --- | --- |
| `product_options` | Nombre de la opción (Talla, Color, Tamaño…) y `position` | `UNIQUE (tenant_id, product_id, name)` |
| `product_option_values` | Valores de cada opción y `position` | `UNIQUE (tenant_id, option_id, value)` |
| `product_variants` | `title`, `sku`, `price_cents`, `stock`, `selected_options` (JSONB `{opción: valor}`) | `UNIQUE (tenant_id, sku)`, `UNIQUE (tenant_id, product_id, title)`, `CHECK (price_cents >= 0 AND stock >= 0)` |

Reglas:

1. **Las variantes son opcionales.** Un producto sin variantes se vende con su propio `price_cents` y `stock` (comportamiento anterior).
2. **Con variantes, la variante manda** en precio, SKU y stock. `products.stock` se recalcula como la **suma** del stock de sus variantes al crear/actualizar (`StudioController`) y se decrementa junto con la variante en cada compra. `products.price_cents` queda como precio de referencia.
3. **Sincronización en `POST/PATCH /studio/products`**: si el cuerpo trae `options`, se borran y recrean las opciones del producto (reemplazo total). Si trae `variants`, se actualizan las que llegan con `id` válido, se crean las nuevas y se borran las ausentes. Omitir un campo no lo modifica.
4. **Pedidos con snapshot**: `order_items` guarda `variant_id` (FK compuesta, `ON DELETE RESTRICT`), `variant_title`, `sku` y `price_cents` al comprar. Un producto o variante con pedidos no se puede borrar (`DELETE /studio/products/:id` responde 409 si hay pedidos).
5. **Checkout** (`POST /store/:slug/checkout`): cada línea indica `productId` y, si aplica, `variantId`. El servidor descuenta stock con `UPDATE ... WHERE stock >= cantidad` (condición atómica) y falla con 409 si no alcanza. Las líneas se ordenan de forma determinista para evitar *deadlocks* y `checkoutKey` hace el reintento idempotente (bloqueo `pg_advisory_xact_lock` por clave).
6. Contratos TypeScript: `ProductOption`, `ProductVariant`, `ProductInput` en `@vendelier/api-client`. La API devuelve las opciones y variantes dentro del producto (`productInclude` / `productView`).

## Consecuencias

- Hay dos fuentes de stock (producto y variantes) que deben mantenerse coherentes; cualquier ajuste de inventario nuevo (p. ej. movimientos con motivo) debe actualizar ambas o centralizarse en un solo lugar.
- Quitar de un PATCH una variante que ya tiene pedidos viola la FK `RESTRICT`: el cliente debe enviar siempre las variantes existentes o aceptar el error.
- No hay precio comparativo, imágenes por variante ni matriz generada automáticamente; Studio construye la lista de variantes en el cliente.
- El seed crea productos con variantes en las tres tiendas demo.

## Alternativas descartadas

- **Solo atributos JSON en el producto**: no permite SKU, precio ni stock por combinación con integridad.
- **Una fila de producto por combinación**: duplica nombre, descripción e imágenes.
- **Eliminar `products.stock`**: se mantiene por compatibilidad con la UI y el resumen de Studio; queda como deuda.
