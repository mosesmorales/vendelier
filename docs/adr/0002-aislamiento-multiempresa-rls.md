# ADR 0002: Aislamiento multiempresa con claves compuestas, RLS y dos roles

- Estado: Aceptada
- Fecha: 2026-12-02 (documenta lo implementado en `main`)

## Contexto

El criterio de aceptación central del plan es que dos empresas no puedan leer, cambiar ni referenciar recursos de la otra, ni siquiera manipulando identificadores. El plan pide `tenant_id` en las entidades, relaciones compuestas, Row Level Security (RLS) con un rol de aplicación sin *bypass* y contexto por transacción.

## Decisión

1. **`tenant_id` en toda entidad empresarial** y claves únicas `(tenant_id, id)` para que las claves foráneas sean compuestas (`(tenant_id, product_id)` → `products`). Una fila no puede apuntar a otra empresa.
2. **RLS activa** con la política `tenant_context`: `tenant_id = NULLIF(current_setting('vendelier.tenant_id', true), '')::uuid`.
3. **Dos roles** (`infrastructure/docker/postgres/init-roles.sql`), ambos `NOSUPERUSER NOBYPASSRLS`:
   - `vendelier_migrator`: aplica migraciones y seeds (`DATABASE_MIGRATION_URL`).
   - `vendelier_app`: usado por la API (`DATABASE_URL`) con `GRANT` mínimos por tabla.
4. **`withTenant(connection, tenantId, fn)`** (`packages/database/src/index.ts`) abre una transacción y fija `vendelier.tenant_id` solo para ella (`set_config(..., true)`), por lo que es seguro con *connection pooling*.
5. El `tenantId` sale **siempre** de la sesión autenticada (Studio) o del slug de una tienda publicada y activa (Store). Nunca del cuerpo ni de parámetros del cliente.
6. Las operaciones que necesitan cruzar empresas (identidad, membresías, plataforma) no reciben acceso directo a las tablas: se exponen como funciones `SECURITY DEFINER` con `search_path` fijo y `REVOKE ALL ... FROM PUBLIC` + `GRANT EXECUTE` a `vendelier_app`. El rol de aplicación no tiene acceso directo a `users`.
7. Medios: la clave de almacenamiento incluye la empresa (`<empresa>/<imagen>.webp`) y toda lectura verifica que el medio esté referenciado por esa empresa (y, en Store, publicado).

## Consecuencias

- Una consulta olvidada sin filtro por `tenantId` devuelve cero filas en lugar de datos de otra empresa.
- Todo servicio nuevo debe usar `withTenant`; las consultas fuera de él solo ven datos si pasan por una función `SECURITY DEFINER`.
- Cada migración que añade una tabla empresarial debe: incluir `tenant_id`, clave `(tenant_id, id)`, `ENABLE ROW LEVEL SECURITY`, política `tenant_context` y `GRANT` explícitos.
- Las pruebas viven en `packages/database/prisma/tenant-isolation.test.ts` (`pnpm --filter @vendelier/database db:test`) y en el flujo HTTP de `apps/api/test/commerce.test.js` (`API_FLOW_TEST=1`).
- Pendiente: casos con *pooling* real, exportaciones, búsqueda y jobs; resolución por host o subdominio.

## Alternativas descartadas

- **Esquema o base de datos por empresa**: mejor aislamiento físico, pero migraciones y *pooling* mucho más costosos para un MVP.
- **Filtrado solo en código (sin RLS)**: un error de aplicación expone datos entre empresas.
