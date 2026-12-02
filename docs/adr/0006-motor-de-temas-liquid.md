# ADR 0006: Motor de temas Liquid con secciones JSON para Atelier

- Estado: Aceptada como **prueba inicial**; ampliada por el [ADR 0007](0007-configuracion-de-tema-por-tienda.md), que persiste la configuración por tienda, añade la plantilla de producto y el editor de Studio, y reemplaza `renderAtelier` por `renderAtelierPage`
- Fecha: 2026-12-02 (documenta lo implementado en `main`)

## Contexto

El plan quiere un *theme engine* multiempresa: tema Atelier como primera plantilla, personalización por tenant y aislamiento (no ejecutar código arbitrario de una empresa en el origen de otra). Se eligió LiquidJS por su modelo de plantillas conocido (estilo Shopify) y su [modelo de seguridad](https://liquidjs.com/tutorials/security-model.html).

## Decisión

- `packages/theme-engine` (`@vendelier/theme-engine`) renderiza HTML en el servidor a partir de `themes/atelier`:
  - `theme.json` (metadatos y `supportedTemplates: ["index"]`), `layout/theme.liquid`, `templates/index.json` (orden y ajustes de secciones), `sections/*.liquid` con su `*.schema.json`, `snippets/product-card.liquid` y `assets/theme.css`.
  - Secciones disponibles: `hero` (título, texto y destino del botón) y `featured-products` (título y `limit`, 24 por defecto).
- Plantillas cargadas **una vez** desde un mapa fijo en memoria; sin acceso a archivos en tiempo de render.
- Motor endurecido: `dynamicPartials: false`, `ownPropertyOnly`, `outputEscape: "escape"`, `strictFilters`, `strictVariables` y límites de parseo, render y memoria.
- Filtros propios: `money` (MXN con `es-MX`), `safe_url` (solo URLs permitidas) e `image_url` (solo rutas internas de medios).
- Cada render recibe un contexto nuevo (`AtelierInput`): nombre público, logos, paletas validadas (`#RRGGBB`), URLs internas de medios y hasta 24 productos de la empresa. `sections` y `order` pueden sobrescribir los valores de `index.json`; `getAtelierSchema()` expone los esquemas.
- El backend sirve el resultado en dos rutas:

| Ruta | Datos | Cabeceras |
| --- | --- | --- |
| `GET /api/store/<slug>/atelier` | Tienda publicada y activa, tema publicado | `no-store`, `X-Robots-Tag: noindex, nofollow`, CSP restrictiva |
| `GET /api/studio/appearance/storefront/atelier` | Borrador guardado de la sesión de Studio | Igual, más `private`, CSP `sandbox` |

- La CSP permite únicamente imágenes internas y la hoja de estilos verificada por hash. La página no ejecuta scripts.

## Consecuencias

- La compra y el catálogo interactivo siguen en `/tiendas/<slug>` (Next.js). La vista Liquid es una vista previa pública y no reemplaza al storefront.
- **Pendiente** (ver ADR 0007 para lo ya resuelto): plantillas de colección, búsqueda y carrito, vista previa en otro origen y publicar Atelier como catálogo principal. Persistir secciones y orden, el editor, la plantilla de producto y el historial con rollback ya existen.
- Se sirve desde el mismo origen que la API; el aislamiento depende de CSP y `sandbox`. Un origen aparte para el contenido de tema reduciría el riesgo (ver plan).
- Los esquemas (`SectionSchemaField`) soportan `text`, `url` y números con `min`/`max`; añadir un tipo implica actualizar el motor y el editor.

## Alternativas descartadas

- **Renderizar plantillas en React con configuración JSON**: más cómodo, pero no permite un formato de tema portable ni extensible por terceros.
- **Permitir Liquid editable por la empresa desde ya**: requiere un modelo de revisión y aislamiento que aún no existe.
