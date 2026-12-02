# ADR 0007: Configuración de tema por tienda con revisiones y editor visual

- Estado: Aceptada
- Fecha: 2026-12-02
- Continúa a [ADR 0006](0006-motor-de-temas-liquid.md) (que dejaba pendiente persistir secciones y orden por tienda)

## Contexto

El plan maestro (§9) pide que dos tiendas usen el mismo tema Atelier con configuración distinta, que el comerciante cambie contenido, orden de secciones y ajustes sin tocar código, y que el preview y la tienda usen el mismo renderer. También exige publicación atómica, concurrencia optimista y reversión. La compatibilidad con temas de Shopify **no** es un objetivo: el contrato es propio.

## Decisión

### Contrato del tema (`themes/atelier`, `packages/theme-engine`)

- Archivos: `theme.json`, `layout/theme.liquid` y `layout/groups.json` (encabezado y pie por defecto), `templates/{index,product}.json`, `sections/*.liquid` con su `*.schema.json`, `snippets/`, `config/settings.{schema,defaults}.json`, `locales/{es,en}.json` y `assets/theme.css`.
- El tema se lee una sola vez al cargar el módulo (`loadTheme`). Un tema mal formado (esquema inválido, sección sin esquema, valores por defecto inválidos) falla al arrancar. El render no toca el sistema de archivos.
- Cada sección declara `enabledOn` (plantillas o grupos donde puede colocarse) y `limit` (instancias máximas). Tipos de ajuste: `text`, `textarea`, `url`, `range`, `select`, `checkbox`, `color` e `image_picker`. Añadir un tipo implica actualizar `schema.ts` y `theme-controls.tsx`.
- Objetos Liquid, todos DTO planos construidos campo por campo: `shop`, `settings`, `section`, `product` (con opciones y variantes), `collection`, `cart` (vacío: el carrito vive en el navegador), `routes` y `request`. Filtros propios: `money`, `image_url`, `safe_url`, `product_url` y `t` (traducciones con interpolación y alternativa al idioma por defecto). `renderPage` pasa los objetos como `globals` para que los snippets (`{% render %}` tiene alcance aislado) también los vean.
- Una sección que falla al renderizar se omite (y se registra en el log) en lugar de romper la página; en el preview se muestra un aviso.

### Configuración editable

`ThemeConfig` es un JSON simple: `settings` globales, y por cada plantilla (`templates.index`, `templates.product`) y grupo (`groups.header`, `groups.footer`) un `{ sections, order }`. Cada sección tiene ID estable, `type` y `settings`.

- `validateThemeConfig` (estricta) se usa al guardar y publicar: informa todos los problemas con su ruta (`templates.index.sections.hero_01.settings.buttonUrl`), no repara nada en silencio y rechaza tipos desconocidos, secciones no permitidas en la plantilla, duplicados, límites, URLs (`javascript:`, `//host`, `http:`), colores, rangos, opciones, texto con caracteres de control, imágenes que no son UUID y claves desconocidas.
- `resolveThemeConfig` (tolerante) se usa al leer datos guardados: lo inválido vuelve a los valores por defecto, de modo que un cambio de esquema no deja caída una tienda.
- Las imágenes (`image_picker`) se guardan como ID de medio de la propia tienda; se verifica su pertenencia y `mediaIds` queda desnormalizado en la revisión para autorizar su descarga pública solo cuando la revisión publicada las usa.

### Persistencia (`store_themes`, `theme_revisions`; migración `20261202000000_theme_revisions`)

- `theme_revisions`: instantánea de la configuración con `number` único por tienda y `state` (`draft` o `published`). Un trigger impide modificar una revisión publicada y los campos de identidad de un borrador; el rol de la aplicación no tiene `DELETE`.
- `store_themes`: un registro por tienda con los punteros `draft_revision_id` y `published_revision_id`, `draft_version` (contador de concurrencia optimista) y `revision_counter`.
- Ambas tablas llevan `tenant_id`, FKs compuestas, RLS (`tenant_context`) y `GRANT` mínimos.
- **Guardar borrador** (`PUT /api/studio/theme/draft`): valida, comprueba medios y avanza `draft_version` solo si el cliente presenta la versión leída; si no, 409. El `UPDATE` condicional serializa a los escritores concurrentes.
- **Publicar** (`POST /api/studio/theme/publish`): revalida el borrador almacenado, inserta una copia como revisión `published` inmutable con el siguiente número y mueve el puntero publicado, todo en una transacción. El borrador sigue siendo editable. Una revisión inválida nunca reemplaza a la publicada. Los números solo crecen (el borrador ocupa el número 1, así que la primera publicación es la versión 2).
- **Rollback** (`POST /api/studio/theme/revisions/:id/restore`): publica de nuevo la configuración de una revisión anterior como una revisión nueva con `restored_from_id`. El historial queda lineal e inmutable y el borrador no se toca. Si la revisión ya no valida contra el tema actual, responde 422.
- Roles: guardar y publicar `owner`, `admin` y `catalog`; restaurar `owner` y `admin`; leer, cualquier miembro.
- Hasta la primera publicación la tienda muestra los valores por defecto del tema. El seed publica una configuración distinta por tienda demo (criterio 4 del plan).

### Render y editor

- `GET /api/store/<slug>/atelier` y `GET /api/store/<slug>/atelier/products/<id>` renderizan en servidor la revisión **publicada** (más la apariencia publicada). `GET /api/studio/theme/preview?template=&productId=` renderiza el **borrador guardado** con el mismo `renderTenantPage`. El antiguo `GET /api/studio/appearance/storefront/atelier` se conserva y ahora también usa el borrador de configuración.
- La CSP del preview es `sandbox allow-same-origin`, sin `allow-scripts` y con `default-src 'none'`: ningún script puede ejecutarse y el documento puede cargar los medios del comerciante con su cookie (con `sandbox` a secas la cookie no viaja y las imágenes salen rotas dentro del iframe de Studio).
- Studio (`#tema`): árbol de secciones (encabezado, secciones de la plantilla con subir, bajar, quitar y agregar, pie), vista previa en un iframe con selector de tamaño y producto, y formulario derivado del esquema (`theme-editor.tsx`, `theme-controls.tsx`). Las ediciones se guardan solas tras 900 ms de inactividad; los errores de validación del servidor se muestran bajo cada campo; un 409 pide recargar; publicar pide confirmación y el historial permite volver a una versión.

## Consecuencias

- La página Liquid sigue siendo una vista pública aparte: el carrito, el checkout y las variantes interactivas siguen en `/tiendas/<slug>` (React). El botón de compra de la ficha enlaza a esa ruta. Hacer que Atelier sea el catálogo principal requiere JavaScript de carrito controlado por la plataforma (pendiente).
- El orden de secciones se edita con botones, no con arrastrar y soltar; no hay bloques, presets ni colecciones (`collection` es siempre «todos», máximo 24).
- Los colores, el logotipo y el banner siguen en «Apariencia y marca» con su propio borrador y publicación; el tema publica secciones, orden y ajustes de tipografía y esquinas. Unificar ambas publicaciones es una decisión de producto abierta.
- Las fuentes son pilas del sistema (`system`, `humanist`, `serif`), porque la CSP no permite cargar fuentes externas. Una lista de fuentes aprobadas con archivos propios queda pendiente.
- El preview sigue en el mismo origen que la API. Un origen aislado con acceso temporal (plan §9.8) queda pendiente.
- Sin temas de terceros ni edición de código por el comerciante: el código del tema es propio y revisado.

## Alternativas descartadas

- **Un solo registro editable con columnas `draft`/`published`** (como `tenant_theme_settings`): no ofrece historial ni rollback sin sobrescribir.
- **Mover el puntero publicado a una revisión antigua** en el rollback: obliga a que «publicada» no sea monótona y complica la auditoría; copiar a una revisión nueva conserva un historial lineal.
- **Vista previa con `srcdoc` y configuración sin guardar**: evita el guardado automático, pero el documento queda con origen opaco y sin cookie (imágenes rotas) y duplica la ruta de render.
