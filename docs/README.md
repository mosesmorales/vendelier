# Documentación de Vendelier

| Documento | Para qué sirve |
| --- | --- |
| [CONTEXT.md](CONTEXT.md) | Punto de partida: visión, stack real, estructura, estado frente al plan, prioridades, cómo correr y deuda conocida. |
| [../CLAUDE.md](../CLAUDE.md) | Reglas y atajos para agentes de código. |
| [architecture/modular-monolith.md](architecture/modular-monolith.md) | Arquitectura de dos aplicaciones (Next.js + NestJS), proxy `/api`, variables de entorno y motor de temas. |
| [architecture/foundations.md](architecture/foundations.md) | Responsabilidades por frente, contratos vigentes, hitos del MVP. |
| [architecture/branding-media.md](architecture/branding-media.md) | Apariencia y marca por empresa, importación y almacenamiento de imágenes. |
| [database/local.md](database/local.md) | PostgreSQL local, migraciones, seeds, roles y aislamiento. |
| [database/store-packages.md](database/store-packages.md) | Formato `store.json` (seed e importación de catálogo), fotos demo, colecciones y movimientos de inventario. |
| [adr/](adr/README.md) | Decisiones de arquitectura (separación de apps, RLS, variantes, auditoría, RBAC, Liquid). |
| [../resources/Vendelier_Plan_Maestro_Adaptativo.md](../resources/Vendelier_Plan_Maestro_Adaptativo.md) | Plan adaptativo v1.1: temas Liquid, módulos de API, criterios de aceptación del MVP. |
| [../resources/Vendelier_Plan_Maestro_Implementacion.pdf](../resources/Vendelier_Plan_Maestro_Implementacion.pdf) | Plan maestro v2.0 (especificación, no estado). |

## Mantenimiento

- Cada cambio de contrato (endpoint o tipo de `@vendelier/api-client`), migración o flujo actualiza el documento correspondiente y su comando de verificación.
- Cuando cambie el estado de una funcionalidad del plan, actualiza la tabla de [Estado frente al plan](CONTEXT.md#4-estado-frente-al-plan).
- Una decisión que afecte a más de un paquete o sea costosa de revertir se registra como ADR.
- El plan maestro propone también `docs/api`, `docs/design`, `docs/requirements` y `docs/runbooks`; aún no existen. OpenAPI se genera en ejecución (`/api/docs-json`).
