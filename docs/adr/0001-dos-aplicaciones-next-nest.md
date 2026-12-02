# ADR 0001: Dos aplicaciones (Next.js y NestJS) con proxy `/api`

- Estado: Aceptada
- Fecha: 2026-12-02 (documenta lo implementado en `main`)

## Contexto

El plan maestro propone «Next.js + NestJS REST API + módulos de dominio + PostgreSQL» como **monolito modular** con límites explícitos. La primera versión del repositorio ejecutaba la API de Nest dentro del proceso de Next.js. Eso acoplaba los ciclos de arranque, mezclaba dependencias de servidor (Prisma, `sharp`, AWS SDK) con el empaquetado de Next y dificultaba probar la API sola.

## Decisión

Separar el código en dos aplicaciones del mismo monorepo, desplegables por separado:

- `apps/vendelier` (`@vendelier/app`): Next.js 16, puerto `3000`. Sirve Web, Control, Studio y Store.
- `apps/api` (`@vendelier/api`): NestJS standalone, puerto `4000`, prefijo global `/api` (`API_PREFIX`).

Las páginas llaman siempre a `/api/...` en su **mismo origen**. El Route Handler `apps/vendelier/app/api/[...path]/route.ts` reenvía en tiempo de ejecución a `API_INTERNAL_URL` (por defecto `http://127.0.0.1:4000`), conserva cookies y cabeceras, y entrega cuerpos binarios (imágenes WebP) y HTML (vista Liquid) sin transformarlos. No se usan `rewrites` de `next.config.ts`: la URL del backend se resuelve al atender cada petición, no al compilar.

Reglas derivadas:

1. El navegador solo conoce el origen del frontend; la cookie de sesión (`vendelier_session`, HTTP-only, `SameSite=Lax`) pertenece a ese origen.
2. El backend valida el encabezado `Origin` en métodos de escritura. Acepta el origen público configurado (`VENDELIER_ORIGIN`), el de la propia petición y la lista `API_CORS_ORIGINS` (por defecto `localhost` y `127.0.0.1`, puertos `3000` a `3003`).
3. El backend sigue siendo un **monolito modular** (un solo proceso y una sola base de datos). Los límites de dominio se expresan en `apps/api/src/commerce` y en `packages/database`.
4. Los tipos compartidos viven en `@vendelier/api-client`; no hay generación desde OpenAPI todavía.
5. `pnpm dev` y `pnpm start` ejecutan ambos procesos con Turborepo; `pnpm test:integration` arranca los dos en puertos efímeros y verifica el reenvío.

## Consecuencias

- Se puede desplegar o escalar cada aplicación por separado y probar la API sin Next.
- Cada petición pasa por un salto HTTP adicional. El Route Handler lee el cuerpo completo (`arrayBuffer`) antes de reenviar, así que no hay *streaming* de subidas grandes; el límite práctico lo marca el backend.
- El Route Handler no añade `X-Forwarded-*` ni reescribe `Host`. Detrás de un proxy HTTPS hay que definir `VENDELIER_ORIGIN` y `SESSION_COOKIE_SECURE=true` en el backend.
- `localhost` y `127.0.0.1` (puertos `3000` a `3003`) son orígenes de desarrollo válidos sin configurar `VENDELIER_ORIGIN` (ver [Contexto](../CONTEXT.md#6-cómo-correr-el-proyecto)).
- Se mantiene una sola fuente de verdad para reglas de negocio: el backend. Next no accede a PostgreSQL.

## Alternativas descartadas

- **Todo dentro de Next.js (Route Handlers o servidor Nest embebido)**: menos piezas, pero acopla despliegue y dependencias.
- **`rewrites` de Next.js**: resuelven el destino en build y no permiten cambiar `API_INTERNAL_URL` sin recompilar.
- **Llamar al backend desde el navegador con CORS**: expone un segundo origen y complica la cookie de sesión.
- **Microservicios**: el plan pide monolito modular al inicio.
