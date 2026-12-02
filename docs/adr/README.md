# Decisiones de arquitectura (ADR)

Cada ADR registra una decisión que afecta a más de un paquete o que sería costoso revertir. Formato: *Estado, Contexto, Decisión, Consecuencias, Alternativas*. Para cambiar una decisión, crea un ADR nuevo que reemplace al anterior y marca el anterior como «Reemplazado por».

| ADR | Decisión | Estado |
| --- | --- | --- |
| [0001](0001-dos-aplicaciones-next-nest.md) | Separar el frontend (Next.js) y el backend (NestJS) en dos aplicaciones con proxy `/api` | Aceptada |
| [0002](0002-aislamiento-multiempresa-rls.md) | Aislamiento multiempresa con claves compuestas, RLS y dos roles de base de datos | Aceptada |
| [0003](0003-variantes-de-producto.md) | Variantes con opciones por producto y stock por variante | Aceptada |
| [0004](0004-auditoria-de-plataforma.md) | Bitácora de auditoría de plataforma escrita por funciones `SECURITY DEFINER` | Aceptada |
| [0005](0005-rbac-membresias-por-tienda.md) | Roles por tienda y gestión de equipo | Aceptada |
| [0006](0006-motor-de-temas-liquid.md) | Motor de temas Liquid con secciones JSON para Atelier | Aceptada (ampliada por 0007) |
| [0007](0007-configuracion-de-tema-por-tienda.md) | Configuración de tema por tienda con revisiones y editor visual | Aceptada |

## Plantilla

```markdown
# ADR NNNN: Título

- Estado: Propuesta | Aceptada | Reemplazada por ADR XXXX
- Fecha: AAAA-MM-DD

## Contexto
## Decisión
## Consecuencias
## Alternativas descartadas
```

Las fechas de los ADR 0001 a 0006 corresponden a la documentación retroactiva de decisiones ya implementadas en `main` (commit `53ee83f`).
