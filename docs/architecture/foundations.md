# Fundaciones y estado de Vendelier

El [plan de implementación original](../../resources/Vendelier_Plan_Maestro_Implementacion.pdf) define las superficies y los hitos. La [arquitectura de dos aplicaciones](modular-monolith.md) documenta la separación en frontend Next.js y backend NestJS. El [contexto del proyecto](../CONTEXT.md) resume el estado frente al plan y las [decisiones (ADR)](../adr/README.md) explican el porqué.

## Responsabilidades

| Frente | Rutas principales | Entrega actual |
| --- | --- | --- |
| Frontend | `apps/vendelier/app`, `packages/ui`, `packages/theme`, `packages/api-client` | Aplicación Next.js 16 con Web, Control, Studio y Store, proxy dinámico `/api/[...path]`, cliente HTTP tipado, variantes y carrito persistente en `localStorage`. |
| Backend | `apps/api/src` | Aplicación NestJS standalone bajo `/api`. API modular de cuentas, Studio (productos con variantes, eliminación, pedidos), catálogo público, checkout idempotente por variante y control de plataforma con auditoría. |
| Base de datos | `packages/database`, `infrastructure/docker/postgres` | PostgreSQL 17, Prisma 7, 5 migraciones (fundación e identidad, comercio simulado, branding/medios, variantes y control de plataforma, RBAC y membresías), seeds completos con 3 tiendas y políticas RLS. |
| Motor de temas | `packages/theme-engine`, `themes/atelier` | Render HTML con LiquidJS de las plantillas `index` y `product` de Atelier a partir de una configuración por tienda (secciones, orden y ajustes) validada con esquemas ([ADR 0007](../adr/0007-configuracion-de-tema-por-tienda.md)). |
| Documentación e integración | `README.md`, `CLAUDE.md`, `docs/` (incluye `docs/CONTEXT.md` y `docs/adr/`), `tests/integration.test.mjs`, `.github/workflows` | Inicio local, estado, decisiones compartidas, prueba de integración 2-app y verificación en CI. |

En cada cambio de contrato, migración o flujo, actualiza la guía correspondiente con el comando de verificación. Los cambios de cada frente se revisan en PRs pequeños. Los cambios compartidos pueden incluir el lockfile y los contratos que consumen otros paquetes.

## Límites y contratos existentes

- Las cuatro superficies web comparten la aplicación Next.js (`@vendelier/app`), la tipografía local Space Grotesk, controles y tokens semánticos. Web y Control usan el kit de marca corporativa. Studio y Store mantienen ámbitos de tema independientes para claro y oscuro. Los colores publicados por empresa se aplican sobre los componentes compartidos.
- Studio organiza Resumen, Catálogo e inventario (con opciones, variantes y eliminación de productos sin pedidos), Pedidos (con correo y dirección del comprador), Apariencia y marca y **Equipo y permisos** (`/studio/team`, roles `owner`, `admin`, `catalog`, `orders`, `analyst`) en una barra lateral. El resumen calcula ventas, preparación de pedidos y existencias desde los datos de la empresa.
- `GET /api/health` responde `200` con `{"status":"ok"}` cuando el proceso de la API está activo. El OpenAPI está disponible como JSON en `/api/docs-json` y en la interfaz `/api/docs`.
- `/api/auth` crea una cuenta de propietario y su tienda, y emite una sesión en cookie HTTP-only. `/api/studio` opera sobre la tienda que la API resuelve a partir de esa sesión. El catálogo público se resuelve con el slug de una tienda publicada y activa.
- El checkout simulado toma precios y existencias de PostgreSQL por producto o variante (`product_variants`). Una compra aprobada guarda el pedido, sus líneas (con `variantId` y `variantTitle`) y el descuento atómico de inventario en una transacción. La clave de checkout evita repetir el descuento al reintentar. El storefront persiste el carrito en `localStorage` por slug de tienda.
- `POST /api/auth/login` y `POST /api/store/<slug>/checkout` tienen límite de peticiones en memoria (`apps/api/src/commerce/rate-limit.ts`): ventana fija por cliente y además por cuenta (login, sin importar la dirección) o por tienda y cliente (checkout), respuesta 429 con `Retry-After`. Los intentos rechazados también cuentan. Con varias instancias de la API hará falta un almacén compartido (Redis). Detrás de un proxy, `API_TRUST_PROXY=true` evita que todos los clientes compartan la dirección del proxy.
- `/api/platform/overview` y `PATCH /api/platform/tenants/:slug/status` usan una clave de demostración independiente (`DEMO_ADMIN_TOKEN`), permiten listar tiendas, suspender/reactivar empresas y registrar eventos en `platform_audit_logs`. PostgreSQL separa las identidades de migración y ejecución y aplica RLS a los datos empresariales. Consulta la [guía local de la base](../database/local.md).
- **Tema y secciones** (`/studio#tema`) edita la configuración del tema Atelier con un árbol de secciones, vista previa del borrador guardado y formulario derivado del esquema. API (todo bajo `/api`): `GET /studio/theme` (esquemas, borrador, revisión publicada e historial), `PUT /studio/theme/draft` (`{ version, config }`), `POST /studio/theme/publish` (`{ version }`), `POST /studio/theme/revisions/:id/restore` (`{ version }`, rollback) y `GET /studio/theme/preview?template=index|product&productId=` (HTML). `version` es el contador de concurrencia optimista: un valor obsoleto responde 409 y una configuración inválida 400 con `issues: [{ path, message }]`. Guardar y publicar exigen rol `owner`, `admin` o `catalog`; restaurar, `owner` o `admin`.
- La tienda publicada se renderiza en servidor desde la revisión **publicada**: `GET /api/store/:slug/atelier` (inicio) y `GET /api/store/:slug/atelier/products/:productId` (ficha). Las imágenes elegidas en el tema se sirven públicamente solo si la revisión publicada las referencia. La compra sigue en `/tiendas/:slug`.
- Studio y Storefront resuelven su marca publicada de forma independiente. El [editor de marca y almacenamiento de imágenes](branding-media.md) guarda borradores y archivos por empresa y valida las referencias de medios para el catálogo y la tienda pública.

## Hitos del MVP

| Hito | Evidencia de salida |
| --- | --- |
| H1. Diseño | Prototipos de Studio y Atelier en los tamaños clave, sistema de diseño aprobado y flujos documentados. |
| H2. Aislamiento | Resolución de tenant, membresías, permisos y pruebas de acceso cruzado desde la API, incluyendo las consultas a PostgreSQL. |
| H3. Catálogo | Un comercio publica productos con variantes y stock y estos aparecen en su propia tienda. |
| H4. Compra sandbox | El servidor valida totales, reserva inventario y confirma el pedido a través de un webhook verificado e idempotente. |
| H5. Demo | Tres tiendas con identidad y catálogo propios, entorno reproducible, documentación de operación y pruebas E2E. |

La demostración cubre alta de un propietario, 3 tiendas seeded con cuentas/productos/variantes/pedidos, catálogo con opciones y variantes, eliminación de productos sin pedidos, tienda pública con carrito persistente, compra como invitado, preparación del pedido, marca por empresa, gestión de equipo con RBAC, secciones JSON en Atelier (`templates/index.json` + `sections/*.schema.json`) y suspensión/auditoría en Control. El pago mediante proveedor externo y webhook verificado sigue pendiente en el alcance del MVP.
