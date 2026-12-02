# Arquitectura de dos aplicaciones (Frontend y Backend)

Vendelier separa la capa web y la API en **dos aplicaciones independientes** dentro del monorepo (`pnpm` + Turborepo). El backend sigue siendo un monolito modular (un proceso, una base de datos), como pide el plan. La decisión y sus alternativas están en el [ADR 0001](../adr/0001-dos-aplicaciones-next-nest.md); el estado general, en [CONTEXT.md](../CONTEXT.md).

Las dos aplicaciones son:

- **Frontend (`apps/vendelier`, `@vendelier/app`)**: Aplicación Next.js 16 (App Router) que sirve Web, Control, Studio y Store, e incluye un proxy dinámico en `app/api/[...path]/route.ts` hacia el backend.
- **Backend (`apps/api`, `@vendelier/api`)**: Aplicación NestJS standalone bajo el prefijo global `/api` que concentra reglas comerciales, autenticación, PostgreSQL/RLS, almacenamiento multimedia y renderizado LiquidJS.

```mermaid
flowchart LR
    Browser[Navegador] --> Next[Next.js · :3000\nWeb, Control, Studio y Store]
    Next -- "/api/[...path]" --> Nest[NestJS · :4000/api]
    Nest --> DB[(PostgreSQL 17)]
    Nest --> Media[Archivos locales o S3]
    Nest --> Liquid[LiquidJS · Atelier]
```

## Servidores y persistencia

- `apps/vendelier` ejecuta Next.js directamente (`apps/vendelier/scripts/dev.mjs` y `start.mjs`, que cargan el `.env` de la raíz y envuelven `next dev --turbopack` y `next start`). El Route Handler `app/api/[...path]/route.ts` reenvía en tiempo de ejecución todas las solicitudes `/api/*` a `API_INTERNAL_URL` (por defecto `http://127.0.0.1:4000`), preservando cookies, cabeceras `Authorization`/`Origin`, respuestas binarias (`image/webp`) y HTML de Atelier.
- `apps/api` (`src/main.ts`) arranca NestJS de forma independiente en `API_HOST:API_PORT` (por defecto `127.0.0.1:4000`) con `globalPrefix: "api"` (configurable vía `API_PREFIX`) y validación de `Origin` y CORS para el frontend. El paquete también exporta `createApp()` para las pruebas automatizadas.
- `packages/database` conserva PostgreSQL, Prisma 7, las migraciones y los roles. Las operaciones por empresa resuelven el contexto a partir de la sesión o del slug publicado y aplican RLS con contexto limitado a la transacción (`withTenant`).
- Para ejecutar en producción, ejecuta `pnpm build` y luego `pnpm start` (que inicia ambos procesos vía Turborepo), o despliega `@vendelier/app` y `@vendelier/api` por separado configurando `API_INTERNAL_URL` en el frontend y `VENDELIER_ORIGIN` / `API_CORS_ORIGINS` en el backend.

## Configuración de variables de entorno

| Variable | App | Uso |
| --- | --- | --- |
| `VENDELIER_HOST` | Frontend | Dirección de escucha de Next.js (dev y producción). Por defecto `127.0.0.1`. |
| `VENDELIER_PORT` | Frontend | Puerto de Next.js (dev y producción). Por defecto `3000`. |
| `API_INTERNAL_URL` | Frontend | URL base del backend usada en runtime por `/api/[...path]`. Se lee del `.env` de la raíz; si falta, usa `http://API_HOST:API_PORT` (por defecto `http://127.0.0.1:4000`). |
| `API_PREFIX` | Backend | Prefijo global de la API. Por defecto `api`; el proxy de Next.js asume `/api`. |
| `API_HOST` | Backend | Dirección de escucha de NestJS. Por defecto `127.0.0.1`. |
| `API_PORT` | Backend | Puerto de NestJS. Por defecto `4000`. |
| `API_CORS_ORIGINS` | Backend | Lista separada por comas de orígenes permitidos por CORS. |
| `VENDELIER_ORIGIN` | Backend | Origen HTTP(S) público del frontend (ej. `https://vendelier.example.com`). Se usa para validar el encabezado `Origin` en escrituras. |
| `SESSION_COOKIE_SECURE` | Backend | Usa `true` con HTTPS para que la cookie de sesión se envíe solo por conexiones seguras. |
| `API_TRUST_PROXY` | Backend | Usa `true` cuando la API está detrás de un proxy de confianza (el de Next.js, un balanceador). El límite de peticiones toma entonces la última dirección de `X-Forwarded-For` en lugar de la del socket. No lo actives si la API está expuesta directamente. Next.js solo rellena ese encabezado cuando falta, así que en despliegue el proxy de borde debe sobrescribirlo. |
| `RATE_LIMIT_LOGIN_MAX`, `RATE_LIMIT_LOGIN_CLIENT_MAX`, `RATE_LIMIT_LOGIN_WINDOW_SECONDS` | Backend | Intentos de `POST /api/auth/login` por cuenta, sin importar el cliente (10), por cliente (50) y ventana en segundos (900). |
| `RATE_LIMIT_CHECKOUT_MAX`, `RATE_LIMIT_CHECKOUT_CLIENT_MAX`, `RATE_LIMIT_CHECKOUT_WINDOW_SECONDS` | Backend | Intentos de `POST /api/store/<slug>/checkout` por tienda y cliente (20), por cliente (60) y ventana en segundos (600). |
| `RATE_LIMIT_DISABLED` | Backend | `true` desactiva el límite (solo para pruebas de carga locales). |
| `DATABASE_URL`, `SESSION_SECRET`, `DEMO_ADMIN_TOKEN`, `MEDIA_*` | Backend | Conexión del rol de aplicación, secretos y almacenamiento multimedia. Consulta `.env.example`. |
| `VENDELIER_DEMO_ASSETS` | Seed | Carpeta externa con fotos reales por tienda (`<carpeta>/<slug>/` y `credits.json`). Por defecto `../vendelier-fotos-demo`. Ver [paquetes de tienda](../database/store-packages.md#3-fotos-reales). |

En desarrollo, `pnpm dev` inicia Next.js y NestJS en paralelo con recarga automática. La salud está en `/api/health` y Swagger en `/api/docs`.

## Origen, CORS y cookies

- El navegador solo se comunica con el origen de Next.js. La cookie `vendelier_session` es HTTP-only, `SameSite=Lax` y se marca `Secure` cuando `SESSION_COOKIE_SECURE=true`.
- En métodos que escriben (`POST`, `PATCH`, `PUT`, `DELETE`), el backend rechaza con 403 un encabezado `Origin` que no coincida con `VENDELIER_ORIGIN`, con el origen derivado del `Host` de la petición ni con la lista `API_CORS_ORIGINS`. Sin configuración, la lista predeterminada es `http://localhost` y `http://127.0.0.1` en los puertos `3000` a `3003`.
- El Route Handler elimina `Host` y reenvía `Origin`. Por eso el origen que ve el backend es el del navegador (por ejemplo `http://127.0.0.1:3000`) mientras el `Host` es el del backend (`127.0.0.1:4000`): **en cualquier despliegue hay que definir `VENDELIER_ORIGIN` con el origen público del frontend**; en desarrollo, `localhost` y `127.0.0.1` (puertos `3000` a `3003`) pasan la verificación sin configurarlo.
- El backend ignora `X-Forwarded-*` al calcular el origen para evitar suplantaciones. Detrás de un proxy TLS, usa `VENDELIER_ORIGIN=https://...` y `SESSION_COOKIE_SECURE=true`.

## Prueba inicial del motor de temas

`packages/theme-engine` carga la plantilla y los parciales propios de `themes/atelier` desde un mapa fijo. La caché guarda plantillas analizadas. Cada render toma un contexto nuevo con nombre público, colores validados, URLs internas de medios y hasta 24 productos de la empresa. La salida HTML escapa el texto y su CSP permite únicamente las imágenes internas y la hoja de estilos verificada por hash. [Modelo de seguridad de LiquidJS](https://liquidjs.com/tutorials/security-model.html)

| Ruta | Datos y acceso |
| --- | --- |
| `/api/store/<slug>/atelier` | Catálogo público de la tienda publicada. Usa el tema publicado o los valores predeterminados. |
| `/api/studio/appearance/storefront/atelier` | Borrador guardado y catálogo de la sesión de Studio. Se sirve con `private, no-store`, `noindex` y CSP `sandbox`. |

La prueba aplica aislamiento del documento mediante CSP en el origen compartido. Las secciones de `templates/index.json` ya tienen esquema (`hero`, `featured-products`), pero la API todavía no persiste su configuración por empresa. El plan conserva como pendientes la vista previa temporal en otro origen, el editor de secciones, el historial de revisiones y la publicación de Atelier como catálogo principal. Ver [ADR 0006](../adr/0006-motor-de-temas-liquid.md). La compra sigue en `/tiendas/<slug>` y usa los contratos de catálogo, variantes, checkout e inventario de la API.

## Verificación

`pnpm test:integration` (`tests/integration.test.mjs`) arranca ambos servidores en puertos efímeros (`@vendelier/api` y `@vendelier/app` en producción) y verifica las cuatro superficies, recursos de Next.js, salud, OpenAPI, acceso al borrador y reenvío `/api/*`. El flujo HTTP con `API_FLOW_TEST=1` comprueba con PostgreSQL la publicación, la separación entre dos empresas, el acceso a imágenes privadas y la distinción entre catálogo público y borrador Liquid. [Comandos de verificación](../../README.md#verificación)
