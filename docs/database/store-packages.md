# Paquetes de tienda (`store.json`), colecciones e inventario

Contrato de datos para el seed, la importación de catálogo de Studio y la tienda pública. Fuente de verdad del formato: [`packages/database/src/store-package.ts`](../../packages/database/src/store-package.ts) (`parseStorePackage` y `parseCatalogPayload`). El esquema JSON [`demo-stores/store.schema.json`](../../packages/database/demo-stores/store.schema.json) solo da autocompletado en el editor.

## 1. Formato `store.json` (versión 1)

Cada tienda demo es una carpeta `packages/database/demo-stores/<slug>/store.json`. El nombre de la carpeta debe ser igual a `store.slug`.

```jsonc
{
  "$schema": "../store.schema.json",
  "schemaVersion": 1,
  "store": {
    "slug": "urban-kicks",                 // ^[a-z0-9]+(-[a-z0-9]+)*$, máx. 63
    "name": "Urban Kicks",                 // máx. 80
    "tagline": "Calzado y accesorios urbanos",  // opcional, máx. 160
    "ownerEmail": "owner@urbankicks.mx",   // el dominio también se usa para admin@, catalogo@, pedidos@, analista@
    "colors": { "accent": "#4A6B11", "surface": "#F4F2ED" }   // #RRGGBB
  },
  "assets": { "logo": "logo.png", "banner": "banner.jpg" },   // opcional (ver §3)
  "theme": { "id": "atelier", "version": "1.0.0", "config": { /* config parcial de Atelier */ } },  // opcional
  "collections": [ /* opcional, ver abajo */ ],
  "products": [ /* obligatorio, 1 a 500 */ ],
  "orders": [ /* opcional, pedidos de ejemplo */ ]
}
```

### Producto

| Campo | Tipo | Reglas |
| --- | --- | --- |
| `sku` | texto | Obligatorio, máx. 80. Único en todo el paquete, **incluidos los SKU de variantes**. Es la clave de idempotencia del seed y de la importación. |
| `handle` | texto | Opcional. `^[a-z0-9]+(-[a-z0-9]+)*$`, máx. 120, único por tienda. Si falta, se deriva del nombre con `slugify` (minúsculas, sin acentos, guiones). |
| `name` | texto | Obligatorio, máx. 160. |
| `description` | texto | Opcional (por defecto `""`), máx. 5000. |
| `priceCents` | entero | Obligatorio, 0 a 2 147 483 647, centavos MXN. |
| `stock` | entero | Solo sin variantes (por defecto 0). Con variantes se calcula como la suma; si se envía, debe coincidir. |
| `image` | archivo | Opcional. Nombre de archivo (jpg, png, webp, avif, tiff) sin carpetas. Solo lo usa el seed. |
| `options` | lista | Máx. 5: `{ "name": "Talla", "values": ["25 MX", "26 MX"] }` (1 a 30 valores, máx. 60 caracteres, sin repetir). |
| `variants` | lista | Máx. 100: `{ "title", "sku", "priceCents", "stock", "selectedOptions": { "Talla": "25 MX" } }`. Cada variante elige exactamente un valor declarado de cada opción, sin combinaciones repetidas ni títulos repetidos. Opciones sin variantes (o al revés) es un error. |

### Colección

`{ "handle", "title", "description"?, "image"?, "products": ["SKU-PRODUCTO", ...] }`. `handle` con el mismo formato que el de producto y único por tienda; `title` máx. 120; `description` máx. 2000; `products` son SKU **de producto** (no de variante), sin repetir, en el orden en que se muestran. El orden de las colecciones en la lista es su `position`.

### Pedido de ejemplo (solo seed)

`{ "suffix": "1001", "status": "pending" | "fulfilled", "daysAgo": 0..3650, "customer": { "name", "email", "address" }, "items": [{ "sku", "quantity": 1..1000 }] }`. El número queda `VD-<3 primeras letras del slug en mayúsculas>-<suffix>`. `items[].sku` es el SKU de la variante o, si el producto no tiene variantes, el del producto. Los pedidos de ejemplo no descuentan stock.

### Validación

Campos desconocidos son error (para atrapar erratas). Los textos se recortan. Los errores llevan ruta y mensaje en español, listos para mostrarse:

```ts
import { parseStorePackage, parseCatalogPayload } from "@vendelier/database/store-package";

const result = parseCatalogPayload(body);
if (!result.ok) {
  // result.errors: [{ path: "products[2].variants[0].sku", message: "El SKU \"UK-CAP-BLK\" ya se usa en products[1].variants[0].sku." }]
}
```

`@vendelier/database/store-package` no carga Prisma: se puede importar desde la API o desde Next.

## 2. Importación de catálogo (Studio)

El cuerpo de `POST /api/studio/catalog/import` es la parte de catálogo de `store.json`: `{ "products": [...], "collections": [...]? }`, validado con `parseCatalogPayload`. Reglas de base de datos que la importación debe respetar:

- Idempotencia por `sku` de producto (`@@unique([tenantId, sku])`) y de variante (`@@unique([tenantId, sku])` en `product_variants`).
- `products.handle` es `NOT NULL` y único por tienda. Si la API inserta `""`, el trigger `products_default_handle` lo deriva del nombre y agrega `-2`, `-3`… si choca. Cambiar el nombre no cambia el handle (URL estable).
- Colecciones idempotentes por `(tenant_id, handle)`.
- Llama `setStockContext(tx, { reason: "import", actorId })` al inicio de la transacción para que los movimientos de inventario queden con ese motivo (ver §4).
- `image` no aplica en la importación por API (es un archivo local del seed); las imágenes se suben aparte.

## 3. Fotos reales

Las fotos viven **fuera del repositorio**: `VENDELIER_DEMO_ASSETS/<slug>/` (ruta absoluta o relativa a la raíz del repo). Si la variable no está definida se usa la carpeta hermana `../vendelier-fotos-demo`. Para cada elemento se busca, en este orden:

| Elemento | Archivo |
| --- | --- |
| Logo | `assets.logo` o `logo.<ext>` |
| Banner | `assets.banner` o `banner.<ext>` |
| Producto | `image` o `<handle>.<ext>` |
| Colección | `image` o `collection-<handle>.<ext>` |

Extensiones: jpg, jpeg, png, webp, avif, tif, tiff. Cada foto debe tener su crédito en `<slug>/credits.json`; una foto sin crédito **no se usa**:

```json
{
  "tenis-volta-runner.jpg": { "author": "Nombre", "source": "Unsplash", "license": "Unsplash License", "url": "https://unsplash.com/photos/..." }
}
```

El seed las convierte con `sharp` a WebP (calidad 82, sin metadatos EXIF; productos y colecciones hasta 1600 px, logo 512 px, banner recortado a 1600×600) y las guarda en `MEDIA_ROOT/<tenantId>/<id>.webp`. Lo que no tenga foto recibe la ilustración sintética de siempre. Revisa qué encontró sin tocar la base:

```powershell
pnpm --filter @vendelier/database demo-stores:check
```

## 4. Tablas nuevas (migración `20261203000000_handles_collections_stock_movements`)

| Tabla | Columnas | Notas |
| --- | --- | --- |
| `products` | `+ handle TEXT NOT NULL DEFAULT ''` | `CHECK` de formato, único `(tenant_id, handle)`. `vendelier_app` puede `UPDATE (handle)`. |
| `collections` | `id`, `tenant_id`, `handle`, `title`, `description`, `position`, `image_id`, `created_at`, `updated_at` | Únicos `(tenant_id, id)` y `(tenant_id, handle)`; FK compuesta a `media_assets`. |
| `collection_products` | `tenant_id`, `collection_id`, `product_id`, `position` | PK `(tenant_id, collection_id, product_id)`; FKs compuestas con `ON DELETE CASCADE` (borrar un producto o una colección quita sus vínculos). |
| `stock_movements` | `id`, `tenant_id`, `product_id`, `variant_id`, `delta`, `balance_after`, `reason`, `note`, `order_id`, `actor_id`, `created_at` | De solo anexado. `vendelier_app` solo tiene `SELECT`. |

Todas con RLS `tenant_context`. `GRANT` a `vendelier_app`: `SELECT, INSERT, DELETE` en `collections` y `collection_products`; `UPDATE (handle, title, description, position, image_id, updated_at)` en `collections` y `UPDATE (position)` en `collection_products`.

### Movimientos de inventario

Los escribe la base de datos, no la aplicación: cada vez que cambia `stock` en `product_variants` (o en `products` sin variantes) un trigger anexa un movimiento con `delta` y `balance_after`. Así ningún flujo (checkout, Studio, importación, seed) puede cambiar stock sin dejar rastro.

- Unidad de inventario: la variante; el producto solo cuando no tiene variantes (`variant_id` nulo).
- Motivo (`stock_movement_reason`): `initial`, `sale`, `return`, `restock`, `adjustment`, `damage`, `import`. Sin contexto: `initial` al crear y `adjustment` al modificar.
- Contexto por transacción con `setStockContext(tx, { reason, note?, orderId?, actorId? })` de `@vendelier/database`. Dura hasta el fin de la transacción (las altas de productos sin variantes se registran al confirmar).
- `order_id` tiene FK **diferida**: el checkout puede generar el `id` del pedido, fijar el contexto `{ reason: "sale", orderId }`, descontar stock y crear el pedido después.
- **Regla de ADR 0003 en la base**: al confirmar, si el producto tiene variantes, `products.stock` se recalcula como la suma de las variantes. El código que ya lo mantiene a mano sigue funcionando; el que lo olvide queda corregido.
- Borrar una variante o un producto borra sus movimientos (no se pueden borrar si tienen pedidos).
- La migración crea un saldo de apertura `initial` («Saldo de apertura») por cada variante o producto sin variantes con stock.

Ejemplo de checkout:

```ts
await withTenant(db, tenantId, async (tx) => {
  const orderId = randomUUID();
  await setStockContext(tx, { reason: "sale", orderId });
  // ... descontar stock de variantes/productos ...
  await tx.order.create({ data: { id: orderId, ... } });
});
```

## 5. Seed

```powershell
pnpm --filter @vendelier/database db:seed                          # todas las tiendas de demo-stores/
pnpm --filter @vendelier/database db:seed -- --store bloom          # solo una (se puede repetir)
pnpm --filter @vendelier/database db:seed -- --reset bloom          # borra y recarga esa tienda
```

Sin `--reset` el seed es idempotente: busca por slug, correo, SKU, handle de colección y número de pedido, y no pisa lo que el propietario cambió en Studio. `--reset <slug>` borra en una transacción el catálogo, colecciones, movimientos, pedidos, temas y medios de esa tienda (también los archivos de `MEDIA_ROOT/<tenantId>`), conserva la tienda, sus cuentas, su estado y la bitácora de plataforma (agrega `tenant.reset`), y la vuelve a cargar desde su paquete. Úsalo después de agregar fotos.
