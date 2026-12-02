# ADR 0004: Bitácora de auditoría de plataforma

- Estado: Aceptada
- Fecha: 2026-12-02 (documenta lo implementado en `main`, migración `20261124030000_variants_and_platform_control`)

## Contexto

El plan indica que la suspensión de un tenant debe bloquear el acceso según una política explícita y **quedar auditada**, que no se habilita la impersonación indiscriminada y que Super Admin solo ve información agregada necesaria para operar. El rol de aplicación no puede saltarse RLS ni leer datos de otras empresas, así que Control necesita una vía acotada.

## Decisión

1. **Tabla `platform_audit_logs`**: `id`, `actor`, `action`, `target_tenant_id` (FK a `tenants`, `RESTRICT`), `target_slug`, `details` (JSONB), `created_at`; índices por fecha y por tenant. Es una bitácora **de plataforma**, no de los cambios internos de una tienda.
2. **Escritura solo desde la base de datos**: `vendelier_platform_set_tenant_status(slug, status, actor, reason)` es `SECURITY DEFINER`, actualiza `tenants.status` y escribe la fila de auditoría en **la misma transacción**. Registra `tenant.suspended` o `tenant.activated` con `{status, reason}`. `vendelier_app` solo tiene `EXECUTE` sobre las funciones, no `INSERT` directo.
3. **Lectura acotada**: `vendelier_platform_audit_logs(max_rows)` devuelve entre 1 y 200 filas ordenadas por fecha descendente.
4. **API** (`PlatformController`, requiere `Authorization: Bearer <DEMO_ADMIN_TOKEN>`):
   - `GET /api/platform/overview`: tiendas, métricas agregadas y últimos eventos de auditoría.
   - `PATCH /api/platform/tenants/:slug/status` con `{ status, reason }`.
5. **Efecto de la suspensión**: `vendelier_find_member_tenant` y la resolución de tiendas publicadas solo consideran tenants con `status = 'active'`. Una tienda suspendida deja de responder en Store y sus miembros pierden la sesión efectiva en Studio (401 «An active store membership is required»).
6. **Sin impersonación**: no existe ningún endpoint que emita sesiones de tienda desde Control.

## Consecuencias

- El actor registrado es siempre `demo-admin`: el token compartido no identifica a una persona. Sustituirlo por usuarios de plataforma con roles propios es prerrequisito para uso real.
- La bitácora cubre solo suspensión y reactivación. Otros eventos (publicar tema, cambios de rol, borrar productos) no se auditan todavía; si se añaden por tenant, usar una tabla distinta con `tenant_id` y RLS.
- `RESTRICT` impide borrar una empresa con historial de auditoría.
- Cobertura de pruebas: el flujo `API_FLOW_TEST=1` comprueba `GET /platform/overview` (401 sin token, lista de tiendas y métricas). **No** hay todavía una prueba automatizada que suspenda y reactive una tienda ni que verifique la bitácora: es un hueco a cerrar.

## Alternativas descartadas

- **Registrar desde la API en una segunda consulta**: permite estado cambiado sin auditoría si falla la segunda escritura.
- **Dar `BYPASSRLS` a un rol de plataforma**: demasiado amplio; las funciones `SECURITY DEFINER` exponen solo lo necesario.
- **Eliminar físicamente a la empresa**: el plan prevé suspensión reversible.
