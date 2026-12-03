# Contexto de Vendelier

Documento de entrada para quien llegue al repositorio (persona o agente). Resume qué es Vendelier, qué hay realmente construido en `main`, qué falta frente al plan y cómo trabajar. Si algo aquí contradice al código, gana el código: corrige este documento.

> Estado documentado: `main` en el commit `53ee83f` (2 apps, variantes, `PlatformAuditLog`, seed de 3 tiendas, RBAC y error boundaries). Última revisión: 2 de diciembre de 2026.

## 1. Visión

Vendelier («The Art of Commerce») es un SaaS de comercio electrónico **multiempresa** para negocios independientes de México: una sola infraestructura, varias empresas, y marca, datos y configuración aislados por empresa. El objetivo es un MVP demostrable (portafolio) con compra en modo prueba y una base para comercializarlo después.

### Documentos de planificación

| Documento | Qué aporta |
| --- | --- |
| [`resources/Vendelier_Plan_Maestro_Implementacion.pdf`](../resources/Vendelier_Plan_Maestro_Implementacion.pdf) (v2.0, 24 nov 2026) | Producto, diseño (tokens, Stitch/Figma), módulos de Studio y Store, modelo de datos conceptual, hitos H1–H5 y roadmap de 16 semanas. |
| [`resources/Vendelier_Plan_Maestro_Adaptativo.md`](../resources/Vendelier_Plan_Maestro_Adaptativo.md) (v1.1) | Arquitectura de largo plazo: Theme Engine con LiquidJS (secciones/bloques JSON, revisiones, editor visual), módulos de API, entitlements, Control y los **12 criterios de aceptación del MVP** (§15). |
| `execution-plan.md` y `vendelier-audit.md` (adjuntos del encargo, fuera del repo) | Plan de ejecución y auditoría de código contra el plan v1.1. **Están desfasados**: la auditoría describe un monolito con `server.mjs`, sin variantes, sin seed completo y sin RBAC; casi todo lo de su fase 1 y 2 ya está en `main` (ver §4). |

Ambos planes son **especificaciones de planificación**: no acreditan funcionalidades implementadas. Ante contradicción entre ellos, el PDF v2.0 (más reciente en producto y diseño) manda en producto/UI y el Adaptativo en arquitectura de temas y plataforma. Los logotipos y el kit de marca están en [`resources/kit_logos/`](../resources/kit_logos/).

### Superficies del producto

| Superficie del plan | Ruta actual | Estado |
| --- | --- | --- |
| Website SaaS (landing, registro, login) | `/` | Landing mínima con formulario de registro e inicio de sesión. Sin recuperación de contraseña, precios ni onboarding guiado. |
| Super Admin («Control») | `/control` | Panel con token de demostración (`DEMO_ADMIN_TOKEN`): lista tiendas, métricas agregadas, suspender/reactivar y bitácora de auditoría. Sin usuarios de plataforma ni salud de servicios. |
| Vendelier Studio (panel del comercio) | `/studio` | Resumen, catálogo e inventario (opciones y variantes), pedidos, apariencia y marca, equipo y permisos. |
| Vendelier Store (tienda pública, tema Atelier) | `/tiendas/<slug>` | Catálogo, variantes, carrito en `localStorage`, checkout simulado como invitado. Vista Liquid de Atelier en `/api/store/<slug>/atelier`. |

### Reglas de negocio no negociables (del plan)

- Precio, moneda, stock y totales se validan **en el servidor**; la interfaz no es fuente de verdad.
- Un carrito o una sesión pertenece a **una sola empresa**.
- El pedido guarda un *snapshot* de nombre, SKU, precio y dirección al confirmar.
- El `tenant_id` enviado por el cliente nunca concede acceso; el tenant sale de la sesión o del slug publicado.
- Studio y Storefront tienen identidad independiente (tema por ámbito); Web y Control conservan la marca Vendelier.
- Sin colores de marca fijos en componentes personalizables: usar tokens semánticos.
- Sin datos reales de clientes ni de pago. El checkout es un simulador local.

## 2. Stack real

El plan propone un stack más amplio; esto es lo que **existe hoy**.

| Capa | Realidad en `main` | Plan |
| --- | --- | --- |
| Monorepo | pnpm 10.28.0 + Turborepo 2.11, Node 24.21.0 | Igual |
| Frontend | Next.js 16.4 (App Router, Turbopack), React 19.3, Tailwind CSS 4, lucide-react. Fuente **Space Grotesk** (`@fontsource-variable`). | Urbanist, shadcn/ui, React Hook Form, Zod, TanStack Query |
| Backend | NestJS 12.6 (Express) standalone, `class-validator`, Swagger/OpenAPI en `/api/docs`. | Igual (más Redis/BullMQ, no implementado) |
| Datos | PostgreSQL 17, Prisma 7 (adapter `pg`), migraciones versionadas, RLS. | Igual |
| Auth | Cookie de sesión HTTP-only firmada con HMAC-SHA256 (8 h), contraseñas con `scrypt`. Sin refresh tokens. | JWT + refresh tokens |
| Temas | `@vendelier/theme-engine` con LiquidJS 10 y plantilla `themes/atelier`. | Theme engine por tenant |
| Medios | `sharp` → WebP; almacenamiento local (`.vendelier-local/media`) o S3/MinIO. | Cloudflare R2 |
| Pruebas | Jest (API, ESM), `node:test` (aislamiento de BD e integración 2-app). | Jest + Playwright |
| CI | GitHub Actions: lint, typecheck, test, build, integración, PostgreSQL + RLS, flujo de comercio. | Igual + staging |
| Pagos / correo / caché | **No hay** Stripe, Resend ni Redis. El pago es un simulador (`payment: "declined"` para forzar rechazo). | Stripe Connect sandbox, Resend, Redis |

## 3. Estructura del repositorio

```text
apps/
  vendelier/          @vendelier/app  Next.js (puerto 3000): Web, Control, Studio, Store + proxy /api
  api/                @vendelier/api  NestJS (puerto 4000, prefijo /api): reglas de negocio, auth, medios, Liquid
packages/
  database/           Prisma (schema, migraciones, seed), cliente, withTenant, funciones de plataforma
  api-client/         Tipos y cliente HTTP compartidos (sin build, se transpila desde Next)
  ui/                 Componentes compartidos (shell de dashboard, controles, marca, apariencia)
  theme/              tokens.css (variables --vd-*)
  theme-engine/       Render Liquid de Atelier
themes/atelier/       Plantilla: layout, plantillas JSON (index, product), secciones con esquema, snippets, config, locales, assets
infrastructure/       docker/postgres/init-roles.sql, scripts/start-demo-db.ps1
tests/                integration.test.mjs (arranca API + Next y comprueba el proxy)
docs/                 Esta documentación (ver docs/README.md)
resources/            Plan maestro (PDF) y kit de logotipos
```

Módulos del backend (`apps/api/src/commerce`): `auth`, `studio` (catálogo, pedidos, publicar), `team` (RBAC), `appearance` (temas), `studio-media` y `store` (público), `platform` (control). Aún no están separados en módulos Nest por dominio: todo vive en `CommerceModule`.

### Flujo de una petición

```text
Navegador ─► Next.js :3000 ─► /api/[...path] (Route Handler) ─► NestJS :4000/api/* ─► PostgreSQL (RLS)
```

Las páginas llaman a `/api/...` del mismo origen; el Route Handler reenvía a `API_INTERNAL_URL`. Detalle en [la arquitectura de dos aplicaciones](architecture/modular-monolith.md) y en [ADR 0001](adr/0001-dos-aplicaciones-next-nest.md).

## 4. Estado frente al plan

Leyenda: ✅ hecho · 🟡 parcial · ⬜ pendiente · 🚫 fuera del MVP (fase 2/3).

### Fundaciones y aislamiento

| Elemento | Estado | Notas |
| --- | --- | --- |
| Monorepo, Docker, CI, seeds | ✅ | 3 tiendas demo reproducibles. |
| Tenant en entidades + claves compuestas | ✅ | `@@unique([tenantId, id])` y FKs compuestas impiden referencias cruzadas. |
| RLS con rol sin *bypass* | ✅ | `vendelier_app` (sin `BYPASSRLS`) y `vendelier_migrator`; contexto con `withTenant`. |
| Pruebas de aislamiento | 🟡 | `db:test` y flujo HTTP con `API_FLOW_TEST=1`. Cobertura actual: 2 pruebas de BD y 2 flujos HTTP; faltan casos con *pooling*, exportaciones y jobs. |
| Resolución de tenant por host/subdominio | ⬜ | Hoy el slug va en la ruta `/tiendas/<slug>`. |
| Memberships y roles (RBAC) | ✅ | `owner`, `admin`, `catalog`, `orders`, `analyst`. Ver [ADR 0005](adr/0005-rbac-membresias-por-tienda.md). |
| Usuarios de plataforma separados | 🟡 | Solo un token de demostración, sin usuarios ni roles de plataforma. |

### Studio

| Módulo del plan | Estado | Notas |
| --- | --- | --- |
| Overview | 🟡 | Ventas, pedidos y existencias bajas (menos de 5 unidades). Sin visitas, conversión, funnel ni rango de fechas. |
| Productos | 🟡 | CRUD con SKU, `handle` único por tienda (base de datos), precio, stock, imagen, opciones y variantes. Sin descripción rica. |
| Inventario | 🟡 | Stock por producto y variante, descuento atómico en compra. La base registra cada cambio en `stock_movements` con motivo (`setStockContext`) y recalcula el stock del producto como suma de variantes. Sin reservas ni pantalla de historial. |
| Colecciones | 🟡 | Tablas `collections` y `collection_products` con RLS y datos demo ([paquetes de tienda](database/store-packages.md)); faltan endpoints y pantallas. |
| Pedidos | 🟡 | Lista con cliente y dirección, marcar como preparado. Estados: solo `pending` y `fulfilled`. Sin timeline ni pago/envío separados. |
| Clientes / Analytics | ⬜ | No hay tabla `customers`: el comprador vive en el pedido. |
| Apariencia y marca | ✅/🟡 | Borrador/publicación atómica por ámbito (Studio y Storefront), contraste validado, revisión optimista, importación de imágenes. Falta historial y *rollback* (fase 2) y la lista de fuentes aprobadas. |
| Equipo y permisos | 🟡 | Invitar, cambiar rol, quitar. Los invitados reciben una contraseña aleatoria sin flujo para establecerla (ver §7). |
| Ajustes de empresa | ⬜ | Idioma, moneda, zona horaria, envío. |

### Store (Atelier)

| Módulo del plan | Estado | Notas |
| --- | --- | --- |
| Catálogo, variantes, carrito | 🟡 | Carrito en `localStorage` por tienda. Búsqueda, filtros (disponibilidad, precio máximo) y orden en el cliente (`catalogue.tsx`). Sin categorías, colecciones ni paginación. |
| Detalle de producto con URL propia | ⬜ | Hay panel de compra, no ruta por producto. |
| Wishlist, cuenta de cliente, historial | ⬜ | Checkout solo como invitado. |
| Checkout con pago sandbox | 🟡 | Simulador transaccional e idempotente (`checkoutKey`). **No** hay intención de pago ni webhook verificado (criterio de H4 pendiente). |
| Tema Atelier (Liquid) | 🟡 | Plantillas `index` y `product`, 7 secciones con esquema, filtros `money`/`image_url`/`safe_url`/`product_url`/`t`, configuración por tienda con revisiones draft/published, rollback y editor en Studio (`#tema`). Faltan colección, búsqueda, carrito, bloques y que sea el catálogo principal. Ver [ADR 0006](adr/0006-motor-de-temas-liquid.md) y [ADR 0007](adr/0007-configuracion-de-tema-por-tienda.md). |

### Plataforma

| Elemento | Estado | Notas |
| --- | --- | --- |
| Suspensión de tenant auditada | ✅ | Función `SECURITY DEFINER` que cambia el estado y escribe en `platform_audit_logs` en una sola operación. Ver [ADR 0004](adr/0004-auditoria-de-plataforma.md). |
| Auditoría por tenant (cambios de Studio) | ⬜ | Solo existe la bitácora de plataforma. |
| Salud del servicio | 🟡 | `GET /api/health` (liveness). |
| OpenAPI | 🟡 | Swagger generado desde los decoradores; faltan descripciones y esquemas de error. |

### Criterios de aceptación del MVP (Plan Adaptativo §15)

| # | Criterio | Estado en `main` |
| --- | --- | --- |
| 1 | Dos tenants operan de forma independiente (usuarios, catálogos, pedidos, marca) | ✅ 3 tiendas seed con cuentas, productos con variantes y pedidos; el registro crea tiendas nuevas. |
| 2 | Pruebas negativas de aislamiento | ✅ `db:test` y flujo HTTP (cobertura básica). |
| 3 | Publicar en subdominio sin tocar código | ❌ Solo `/tiendas/<slug>`. |
| 4 | Un mismo tema Liquid para dos tiendas con configuración distinta | ✅ Las 3 tiendas demo publican el mismo Atelier con secciones, orden y ajustes distintos (revisiones por tienda). |
| 5 | Comerciante cambia logo, colores, fuentes, contenido y orden de secciones | 🟡 Logo, banner y colores en «Apariencia»; tipografía (pilas del sistema), esquinas, contenido y orden de secciones en «Tema y secciones». Sin fuentes propias. |
| 6 | Preview y producción usan el mismo renderer; borradores no públicos | ✅ Mismo `renderTenantPage`/`renderAtelierPage`; el borrador exige sesión. |
| 7 | Una revisión inválida no reemplaza la publicada | ✅ Revisión optimista y validación de contraste al publicar. |
| 8 | Catálogo, variantes, stock, carrito y checkout sandbox completos | ✅ Con carrito en `localStorage` y pago simulado. |
| 9 | Reintentos de webhooks no duplican pagos/pedidos/stock | ❌ No hay webhooks (la idempotencia actual es por `checkoutKey`). |
| 10 | Control gestiona empresas y capacidades con auditoría | 🟡 Suspensión/reactivación auditada; sin capacidades, planes ni entitlements. |
| 11 | Pruebas de integración, E2E, seguridad y rendimiento documentadas | 🟡 Integración y aislamiento; sin E2E, carga ni resultados documentados. |
| 12 | Backups, restauración, observabilidad y runbook | ❌ |

Balance: **5 cumplidos, 4 parciales, 3 pendientes** (la auditoría desfasada contaba 3 de 12).

### Hitos del plan

| Hito | Situación |
| --- | --- |
| H1 Diseño validado | Sin prototipos Stitch/Figma en el repo. |
| H2 Aislamiento comprobado | Avanzado (RLS + pruebas); falta cobertura de bordes. |
| H3 Merchant publica catálogo | Cumplido en la demo. |
| H4 Compra sandbox con webhook | **Pendiente**: falta proveedor/webhook e idempotencia por evento. |
| H5 Demo con tres tenants | Cumplido a nivel de datos; faltan E2E (Playwright) y video. |

## 5. Prioridades sugeridas

Orden propuesto según los planes y los huecos reales (confirma con el responsable del producto). De la lista del plan de ejecución, ya están hechos: seed completo, variantes, carrito persistente, gestión de tenants con auditoría, secciones JSON de Atelier, RBAC, borrado de productos, error boundaries y pedidos con correo/dirección. Los siguientes puntos de prioridad media de la auditoría (pasarela, editor visual de temas, categorías, clientes, descuentos, correo, inventario con movimientos, SEO, E2E, subdominios) siguen pendientes y se reparten en los puntos de abajo.

1. **Cerrar la compra sandbox (H4)**: estados separados de pedido/pago/fulfillment, intención de pago simulada, webhook idempotente y reservas de inventario con expiración.
2. **Endurecer seguridad y operación**: recuperación/establecimiento de contraseña (hoy los invitados no pueden entrar), limitación de intentos, variable `VENDELIER_ORIGIN` obligatoria en despliegue, usuarios de plataforma en lugar de token compartido.
3. **Completar Studio MVP**: filtros por fechas y conversión en Overview, movimientos de inventario con motivo, clientes y colecciones.
4. **Storefront de calidad Atelier**: categorías/colecciones, paginación, URL por producto, wishlist, cuenta de cliente.
5. **Calidad**: E2E con Playwright, contraste/responsive, OpenAPI completo, separación de `CommerceModule` en módulos de dominio.
6. **Marca**: migrar la tipografía a Urbanist si se mantiene la decisión del plan (hoy Space Grotesk) y revisar contraste AA.

## 6. Cómo correr el proyecto

Requisitos: Node 24.21.0, pnpm 10.28.0 y PostgreSQL 17 (Docker Compose o instalación local; ver [PostgreSQL local](database/local.md)).

```powershell
pnpm install --frozen-lockfile
Copy-Item .env.example .env          # edita SESSION_SECRET y DEMO_ADMIN_TOKEN (>= 32 caracteres, distintos)
docker compose up --wait postgres
pnpm --filter @vendelier/database db:generate
pnpm --filter @vendelier/database db:migrate
pnpm --filter @vendelier/database db:seed
pnpm dev                             # Next :3000 + Nest :4000
```

- La API acepta por defecto escrituras desde `http://localhost` y `http://127.0.0.1` en los puertos `3000` a `3003` (lista predeterminada de CORS en `apps/api/src/create-app.ts`). Define `VENDELIER_ORIGIN` solo con otro origen público o en despliegue.
- Cuentas demo (contraseña `VendelierDemo2026!`): `owner@urbankicks.mx`, `owner@casastudio.mx`, `owner@bloom.mx`.
- Control (`/control`) pide el valor local de `DEMO_ADMIN_TOKEN`.
- Verificación: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:integration`. Para las pruebas con base de datos: `pnpm --filter @vendelier/database db:test` y `API_FLOW_TEST=1 pnpm --filter @vendelier/api test` (se ejecuta con `SESSION_SECRET` y `DEMO_ADMIN_TOKEN` definidos).

Variables de entorno: [tabla en la arquitectura](architecture/modular-monolith.md#configuración-de-variables-de-entorno).

## 7. Deuda y riesgos conocidos

- **Invitaciones sin acceso**: `POST /studio/team/invite` crea el usuario con una contraseña aleatoria que nadie conoce y no existe recuperación de contraseña. Un invitado nuevo no puede iniciar sesión.
- **Token de plataforma compartido**: `DEMO_ADMIN_TOKEN` es un secreto único; la bitácora registra siempre el actor `demo-admin`.
- **Sin límite de intentos** en `/auth/login` ni en el checkout.
- **Sesión de 8 horas sin revocación** (cookie firmada, sin tabla de sesiones).
- **Una sola tienda por usuario**: `vendelier_find_member_tenant` devuelve una membresía (propietario primero); no hay selector de empresa.
- **Stock duplicado**: `products.stock` y `product_variants.stock` coexisten; con variantes, el stock del producto se mantiene como suma (desde la migración `20261203000000` la base lo recalcula al confirmar cada transacción). Cada cambio queda en `stock_movements` (ver [ADR 0003](adr/0003-variantes-de-producto.md) y [paquetes de tienda](database/store-packages.md#movimientos-de-inventario)).
- **Título de la prueba de integración** menciona «rewrite», pero el proxy es un Route Handler (no `rewrites` de Next).
- **Migraciones**: hay 5 (`foundation`, `simulated_commerce`, `branding_and_media`, `variants_and_platform_control`, `rbac_team_memberships`).
- **Idioma**: la UI está en español; el plan pedía diseño inicial en inglés con soporte de español. No hay capa de i18n.

## 8. Convenciones de trabajo

- PRs pequeños por dominio; no mezclar frontend, backend y base de datos en un cambio si pueden separarse.
- Un cambio de contrato (endpoint, tipo en `@vendelier/api-client`), de migración o de flujo actualiza la doc correspondiente y su comando de verificación.
- Migraciones: nunca editar una ya aplicada; crear una nueva y revisar políticas RLS y `GRANT` del rol `vendelier_app`.
- Secretos fuera del repositorio (`.env` ignorado). Sin datos reales de clientes.
- Decisiones de arquitectura: [`docs/adr/`](adr/README.md).
