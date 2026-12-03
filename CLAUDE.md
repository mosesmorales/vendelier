# CLAUDE.md

Guía para agentes que trabajan en Vendelier. Contexto completo en [`docs/CONTEXT.md`](docs/CONTEXT.md); decisiones en [`docs/adr/`](docs/adr/README.md). Responde y documenta en español (México).

## Qué es

SaaS de comercio electrónico multiempresa («The Art of Commerce») para negocios independientes de México. MVP demostrable con compra en modo prueba. Los planes son [`resources/Vendelier_Plan_Maestro_Implementacion.pdf`](resources/Vendelier_Plan_Maestro_Implementacion.pdf) (producto y diseño) y [`resources/Vendelier_Plan_Maestro_Adaptativo.md`](resources/Vendelier_Plan_Maestro_Adaptativo.md) (arquitectura, temas y criterios de aceptación del MVP): son especificaciones, **no** prueba de lo implementado. Ante duda sobre el estado real, lee el código y [`docs/CONTEXT.md`](docs/CONTEXT.md).

## Dos aplicaciones

| App | Paquete | Puerto | Responsabilidad |
| --- | --- | --- | --- |
| `apps/vendelier` | `@vendelier/app` | 3000 | Next.js 16: Web `/`, Control `/control`, Studio `/studio`, Store `/tiendas/<slug>`. Proxy `app/api/[...path]/route.ts` → `API_INTERNAL_URL`. |
| `apps/api` | `@vendelier/api` | 4000 | NestJS: todo bajo `/api` (auth, studio, store, platform, health, `/api/docs`). Aquí viven las reglas de negocio. |

El navegador solo habla con `:3000`. Next no toca PostgreSQL. Paquetes: `database` (Prisma, migraciones, `withTenant`), `api-client` (tipos compartidos), `ui`, `theme` (tokens `--vd-*`), `theme-engine` (Liquid, plantilla en `themes/atelier`).

## Comandos

```powershell
pnpm install --frozen-lockfile
docker compose up --wait postgres                      # requiere .env copiado de .env.example
pnpm --filter @vendelier/database db:generate
pnpm --filter @vendelier/database db:migrate
pnpm --filter @vendelier/database db:seed
pnpm dev                                               # Next :3000 + Nest :4000
pnpm lint; pnpm typecheck; pnpm test; pnpm build       # antes de cada PR
pnpm test:integration                                  # arranca ambas apps y prueba el proxy
pnpm --filter @vendelier/database db:test              # aislamiento RLS (requiere PostgreSQL)
$env:API_FLOW_TEST=1; pnpm --filter @vendelier/api test  # flujo de comercio contra PostgreSQL
pnpm test:e2e                                          # Playwright: tienda→checkout y Studio→publicar tema (usa Edge en Windows; reutiliza pnpm dev)
```

Requisitos: Node 24.21.0, pnpm 10.28.0, PostgreSQL 17. `SESSION_SECRET` y `DEMO_ADMIN_TOKEN` deben ser distintos y de al menos 32 caracteres. `localhost` y `127.0.0.1` (puertos 3000 a 3003) ya son orígenes permitidos por defecto; `VENDELIER_ORIGIN` solo hace falta con otro origen público o en despliegue. Cuentas demo: `owner@urbankicks.mx`, `owner@casastudio.mx`, `owner@bloom.mx` (`VendelierDemo2026!`).

## Reglas que no se rompen

1. **El servidor es la fuente de verdad** de precio, stock y totales. Nunca confíes en valores del cliente.
2. **Multiempresa**: el `tenantId` sale de la sesión o del slug de una tienda publicada y activa, jamás del cuerpo de la petición. Toda consulta empresarial va dentro de `withTenant(...)` (activa RLS). Tablas nuevas: `tenant_id`, clave `(tenant_id, id)`, FKs compuestas, `ENABLE ROW LEVEL SECURITY`, política `tenant_context` y `GRANT` mínimos a `vendelier_app` ([ADR 0002](docs/adr/0002-aislamiento-multiempresa-rls.md)).
3. **Migraciones**: no edites las ya creadas; añade una nueva en `packages/database/prisma/migrations`. Operaciones entre empresas solo con funciones `SECURITY DEFINER` (`search_path` fijo, `REVOKE ALL ... FROM PUBLIC`).
4. **Roles**: la autorización va en el backend con `AuthService.requireSession(cookie, roles)`; ocultar botones no es seguridad ([ADR 0005](docs/adr/0005-rbac-membresias-por-tienda.md)).
5. **Variantes**: si un producto tiene variantes, el stock del producto es la suma de las variantes ([ADR 0003](docs/adr/0003-variantes-de-producto.md)).
6. **Marca**: Web y Control usan marca Vendelier; Studio y Store usan el tema del tenant. Usa tokens semánticos, no colores de marca fijos en componentes personalizables.
7. **Sin secretos ni datos reales** en el repositorio. `.env` y `.vendelier-local/` están ignorados.
8. El checkout es un **simulador**: no agregues tarjetas, credenciales de pago ni llamadas a proveedores reales sin un ADR y revisión humana.

## Dónde tocar según el cambio

| Cambio | Archivos |
| --- | --- |
| Endpoint nuevo | Controlador y DTO en `apps/api/src/commerce`, vista en `views.ts`, tipos en `packages/api-client/src/index.ts`, documentar en `docs/architecture/foundations.md` |
| Esquema de BD | `packages/database/prisma/schema.prisma` + migración nueva + `seed.ts` + `docs/database/local.md` |
| Datos demo / formato de catálogo | `packages/database/demo-stores/<slug>/store.json`, validador `packages/database/src/store-package.ts`, `docs/database/store-packages.md` |
| Pantalla de Studio | `apps/vendelier/app/studio/*` (estado por hash `#resumen`, `#apariencia`, `#equipo`…) |
| Tienda pública | `apps/vendelier/app/tiendas/[slug]/*` (carrito en `localStorage` por slug; producto en `p/[handle]`, colección paginada en `c/[handle]?page=N`) |
| Tema Atelier | `themes/atelier/**` y `packages/theme-engine/src/index.ts` |
| Variables de entorno | `.env.example` y tabla en `docs/architecture/modular-monolith.md` |

## Convenciones

- Código y comentarios técnicos en inglés; textos de interfaz y documentación en español.
- Dinero en centavos enteros (`priceCents`, `totalCents`), moneda MXN.
- TypeScript estricto, ESM (`.js` en importaciones relativas del backend), versiones de dependencias fijas (sin `^`).
- PRs pequeños por dominio (backend, base de datos, frontend, documentación). Actualiza la doc y el comando de verificación cuando cambie un contrato, una migración o un flujo.
- Commits en español, en imperativo y con alcance claro.

## Estado resumido (revisar `docs/CONTEXT.md` para el detalle)

Hecho: dos apps con proxy, RLS y roles de BD, registro y sesión, catálogo con variantes, checkout simulado idempotente, 3 tiendas demo, apariencia por ámbito con borrador/publicación, equipo y RBAC, Control con suspensión y auditoría, motor Liquid de prueba, error boundaries.

Pendiente prioritario: webhook/estados de pago (H4), recuperación de contraseña e invitaciones utilizables, usuarios de plataforma, inventario con movimientos, clientes y analytics, filtros/colecciones/URL por producto, E2E con Playwright, Urbanist como tipografía.
