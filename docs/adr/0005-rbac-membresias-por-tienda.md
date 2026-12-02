# ADR 0005: Roles por tienda y gestión de equipo

- Estado: Aceptada
- Fecha: 2026-12-02 (documenta lo implementado en `main`, migración `20261124040000_rbac_team_memberships`)

## Contexto

El plan define roles de tenant (Owner, Admin, Catalog, Orders, Analyst) separados del administrador de plataforma, y pide autorización en el backend por acción —no solo ocultar controles en la interfaz— y pantallas de acceso denegado.

## Decisión

1. **Membresías**: tabla `memberships(tenant_id, user_id, role)` con clave `(tenant_id, user_id)` y enum `membership_role` (`owner`, `admin`, `catalog`, `orders`, `analyst`). Un usuario puede tener varias, pero hoy la sesión resuelve **una** tienda (`vendelier_find_member_tenant`: primero propietario, luego la más antigua, solo tiendas activas).
2. **Autorización en el controlador**: `AuthService.requireSession(cookie, roles?)` valida la cookie firmada, resuelve la membresía vigente en la base de datos en cada petición (no confía en el rol guardado en la cookie) y responde 403 si el rol no está permitido.
3. **Matriz vigente** (código en `apps/api/src/commerce`):

| Acción | owner | admin | catalog | orders | analyst |
| --- | :-: | :-: | :-: | :-: | :-: |
| Leer resumen, pedidos y apariencia | ✅ | ✅ | ✅ | ✅ | ✅ |
| Crear, editar y borrar productos; subir medios; guardar y publicar apariencia | ✅ | ✅ | ✅ | | |
| Publicar la tienda (`POST /studio/publish`) | ✅ | ✅ | | | |
| Marcar pedido como preparado (`PATCH /studio/orders/:id/fulfillment`) | ✅ | ✅ | | ✅ | |
| Ver equipo, invitar (`GET`, `POST /studio/team`) y quitar miembros | ✅ | ✅ | | | |
| Asignar rol `admin` en una invitación | ✅ | | | | |
| Cambiar el rol de un miembro (`PATCH /studio/team/:userId`) | ✅ | | | | |

4. **Reglas de protección** en funciones `SECURITY DEFINER` (`vendelier_update_member_role`, `vendelier_remove_tenant_member`): no se puede asignar ni modificar el rol `owner` ni quitar al propietario.
5. **Invitaciones**: `vendelier_invite_tenant_member` busca el usuario por correo y, si no existe, lo crea con un hash de una contraseña aleatoria; luego inserta la membresía. Un duplicado devuelve 409.
6. **UI**: pestaña «Equipo y permisos» (`/studio#equipo`, `team-panel.tsx`). La interfaz oculta lo que el rol no puede hacer, pero la garantía es el backend.

## Consecuencias

- **Un invitado nuevo no puede iniciar sesión**: nadie conoce su contraseña y no hay flujo de recuperación o aceptación de invitación. Es el siguiente paso obligatorio de este ADR (invitación con enlace de un solo uso o restablecimiento de contraseña).
- Un usuario existente invitado a otra tienda obtiene dos membresías, pero solo verá la primera según la regla de resolución; falta un selector de empresa.
- El rol `analyst` hoy equivale a «solo lectura» y puede ver todo el resumen, incluidos datos del comprador en pedidos; revisar si debe limitarse a métricas.
- Los roles de plataforma no existen todavía: Control usa un token compartido ([ADR 0004](0004-auditoria-de-plataforma.md)).
- La matriz está dispersa en llamadas `requireSession([...])`; si crece, centralizarla en una política declarativa.

## Alternativas descartadas

- **Rol global por usuario**: impide que una persona tenga permisos distintos por tienda.
- **Permisos granulares (ACL)**: excesivo para el MVP; los cinco roles del plan cubren los casos.
- **Confiar en el rol de la cookie**: un cambio de rol no surtiría efecto hasta expirar la sesión (8 h).
