# Vendelier — Plan maestro adaptativo de implementación

**Versión:** 1.1 — propuesta de arquitectura con LiquidJS  
**Fecha:** 24 de noviembre de 2026  
**Producto:** SaaS de comercio electrónico multiempresa  
**Referencia funcional:** Shopify  
**Estado:** documento de planificación para diseño e implementación; no describe funcionalidades ya construidas.

## 1. Contexto y visión

Vendelier es una plataforma SaaS que permitirá a diferentes empresas crear, publicar y administrar tiendas de comercio electrónico con una infraestructura común, sin requerir un despliegue o repositorio por cliente. Cada empresa conservará su identidad, sus usuarios, su catálogo, sus clientes, sus pedidos y sus configuraciones independientes.

La referencia funcional es Shopify, no una copia de su código propietario ni de toda su oferta. Se propone adoptar su separación entre motor comercial, administración y temas, utilizando LiquidJS como implementación del lenguaje de plantillas Liquid y construyendo una capa comercial y de personalización propia.

**Visión:** Una plataforma. Infinitas tiendas. Vendelier deberá evolucionar hacia un Commerce Operating System modular, comenzando por un comercio electrónico funcional y seguro.

### Objetivos

- Ofrecer un proceso sencillo de registro, configuración, publicación y operación de tiendas.
- Reutilizar un motor comercial central y un motor de temas independiente.
- Garantizar aislamiento de datos y permisos por empresa desde la primera migración.
- Permitir personalización visual del dashboard y del storefront sin modificar el código fuente por cliente.
- Habilitar funcionalidades según necesidades comerciales, permisos y planes.
- Evitar sobreingeniería: monolito modular primero; extracción de servicios únicamente cuando esté justificada.
- Priorizar el mercado mexicano como hipótesis comercial inicial; validar precios, integraciones y necesidades con clientes reales.

## 2. Ecosistema del producto

| Sistema | Responsabilidad |
|---|---|
| Vendelier Web | Landing, información de planes, registro y onboarding |
| Vendelier Control | Super Admin, tenants, planes, límites, auditoría y soporte |
| Vendelier Studio | Dashboard de cada negocio, catálogo, pedidos y editor de temas |
| Vendelier Store | Storefront público y experiencia de compra |
| Vendelier Commerce Engine | Reglas de negocio, catálogo, inventario, checkout, pagos y pedidos |
| Vendelier Theme Engine | Registro de temas, validación, configuración y renderizado LiquidJS |

Los nombres son propuestas de organización funcional; no implican servicios desplegados de forma independiente.

```mermaid
flowchart TD
    WEB[Vendelier Web] --> API[API modular]
    CONTROL[Vendelier Control] --> API
    STUDIO[Vendelier Studio] --> API
    STORE[Vendelier Store] --> RENDER[Theme Engine / LiquidJS]
    RENDER --> API
    API --> CORE[Commerce Engine]
    CORE --> DB[(PostgreSQL)]
    API --> R2[Almacenamiento multimedia]
    CORE --> PROVIDERS[Pagos y notificaciones]
    STUDIO --> PREVIEW[Vista previa autorizada]
    PREVIEW --> RENDER
```

## 3. Identidad y diseño

- Identidad corporativa: wordmark `vendelier` en minúsculas, V tricolor del concepto 04, paleta negro/lima/crema y tipografía Urbanist.
- Referencias de dashboard y storefront seleccionadas previamente: bases de diseño reutilizables, no restricciones fijas de estilo.
- Los archivos definitivos del logotipo y valores HEX oficiales deberán provenir del paquete de identidad aprobado. No se redefinen en este documento.
- El panel global conserva la identidad de Vendelier. Cada negocio puede personalizar por separado la apariencia de su panel comercial y de su tienda pública.
- Branding por tenant: logo, favicon, colores, fuentes permitidas, radios, estilos de botones y tarjetas, navegación, banners, información de contacto y redes sociales.
- Diseño responsive, accesible, navegación por teclado, contraste suficiente, estados de carga, error, vacío y éxito.
- El sistema de diseño debe usar tokens semánticos y variables CSS, sin codificar colores de una empresa dentro de componentes de negocio.

## 4. Stack y decisiones técnicas

| Capa | Propuesta |
|---|---|
| Interfaces administrativas | Next.js, React, TypeScript |
| Diseño administrativo | Tailwind CSS, shadcn/ui, Urbanist como fuente base |
| Backend | Node.js, NestJS con adaptador Fastify como opción inicial |
| API | REST, OpenAPI, contratos tipados |
| ORM y datos | Prisma ORM, PostgreSQL |
| Motor de temas | LiquidJS, HTML, CSS, JavaScript controlado y JSON |
| Validación | Esquemas compartidos (por ejemplo, Zod) |
| Monorepo | pnpm workspaces y Turborepo |
| Multimedia | Cloudflare R2 o almacenamiento S3 compatible |
| Caché y colas | Redis y BullMQ cuando la carga o fiabilidad lo exijan |
| Pagos comerciales | Adaptador de proveedores; Stripe Connect como candidato |
| Cobro de SaaS | Stripe Billing como candidato |
| Correo | Resend mediante adaptador |
| Despliegue | Next.js en Vercel, PostgreSQL en Neon como opciones; API Node en hosting compatible con su ejecución |
| Pruebas | Jest o Vitest, Playwright, pruebas de integración con PostgreSQL |
| CI/CD | GitHub Actions, Docker para desarrollo y pruebas reproducibles |

**Decisiones pendientes:** validar alojamiento de la API y del renderer, latencia, límites y costos; confirmar NestJS + Fastify frente a Fastify directo; seleccionar proveedores de pago según disponibilidad, responsabilidades y condiciones reales en México. No se necesita Redis ni un worker permanente antes de que exista un caso de uso que los justifique. Si se usan workers persistentes, deben tener un entorno compatible y no depender de la vida de una solicitud serverless.

### 4.1. Estructura del monorepo

```text
vendelier/
├── apps/
│   ├── web/                 # Landing y onboarding
│   ├── control/             # Super Admin
│   ├── studio/              # Panel de comerciantes y editor visual
│   ├── storefront/          # Resolución de rutas y experiencia pública
│   └── api/                 # Monolito modular Node
│       └── src/
│           ├── core/
│           ├── infrastructure/
│           └── modules/
│               ├── auth/
│               ├── tenants/
│               ├── memberships/
│               ├── users/
│               ├── stores/
│               ├── catalog/
│               ├── inventory/
│               ├── media/
│               ├── customers/
│               ├── cart/
│               ├── checkout/
│               ├── orders/
│               ├── payments/
│               ├── shipping/
│               ├── discounts/
│               ├── themes/
│               ├── domains/
│               ├── billing/
│               ├── entitlements/
│               ├── analytics/
│               ├── notifications/
│               └── audit/
├── packages/
│   ├── database/
│   ├── contracts/
│   ├── sdk/
│   ├── ui/
│   ├── validation/
│   ├── config/
│   └── theme-engine/
│       └── src/
│           ├── renderer/
│           ├── context/
│           ├── filters/
│           ├── tags/
│           ├── schemas/
│           ├── loaders/
│           ├── registry/
│           ├── security/
│           └── tests/
├── themes/
│   └── atelier/
├── infrastructure/
├── docs/
├── tests/
├── turbo.json
└── pnpm-workspace.yaml
```

Las aplicaciones frontend son límites lógicos; pueden consolidarse en menos despliegues durante el MVP. El renderer deberá tener una única implementación compartida; la decisión de ejecutarlo junto al storefront o en el backend se validará en el spike técnico.

### 4.2. Arquitectura modular orientada a servicios

```text
catalog/
├── controllers/
├── services/         # Casos de uso y reglas comerciales
├── repositories/     # Persistencia y consultas
├── domain/           # Entidades, invariantes y tipos
├── dto/
├── interfaces/
├── events/
├── tests/
└── catalog.module.ts
```

Flujo habitual: controller → service → repository → Prisma → PostgreSQL. Los módulos se comunican por interfaces públicas, no importando repositorios privados de otros dominios. Los controladores no deben contener reglas de negocio; el frontend tampoco debe decidir precios, descuentos o disponibilidad de forma autoritativa. Mantener transacciones dentro de casos de uso y evitar capas vacías o abstracciones innecesarias.

## 5. Multi-tenancy y modelo de datos

Se propone una base compartida con aislamiento lógico por `tenantId`, sin excluir otras estrategias para clientes empresariales futuros. Un usuario puede pertenecer a varias empresas mediante `Membership`. Inicialmente una tienda por empresa, pero las entidades Tenant y Store se mantienen separadas para permitir múltiples tiendas posteriormente.

| Entidad | Función |
|---|---|
| Tenant, User, Membership | Organización, identidad y pertenencia |
| Role, Permission | Autorización contextual |
| Store, StoreDomain, Branding | Configuración y resolución de tienda |
| Theme, ThemeVersion | Temas y versiones inmutables |
| StoreTheme, ThemeRevision | Instalaciones, borradores y publicación por tienda |
| Product, ProductOption, ProductVariant | Catálogo y opciones genéricas |
| Category, Collection, ProductMedia | Organización y recursos |
| Inventory, InventoryMovement, Reservation | Existencias y reservas |
| Customer, Address | Compradores y direcciones |
| Cart, CartItem, Order, OrderItem | Operaciones de compra |
| Payment, Refund, Fulfillment | Pagos, devoluciones y entregas |
| Discount | Promociones |
| Plan, Subscription, Entitlement | Suscripción, capacidades y límites |
| AuditLog, WebhookEvent, OutboxEvent | Auditoría, deduplicación y eventos |

### 5.1. Seguridad multiempresa

- Resolver tenant desde una membresía autenticada en Studio y desde un dominio validado en el storefront; nunca confiar en un `tenantId` arbitrario del cliente.
- Todas las consultas comerciales deben estar acotadas por tenant y, cuando aplique, store. Incluir claves e índices compuestos y restricciones relacionales que impidan referencias cruzadas.
- Aplicar autorización RBAC y entitlements en backend. El usuario no puede elevar privilegios mediante cambios de interfaz.
- Evaluar e implementar PostgreSQL RLS con roles sin bypass, contexto transaccional y pruebas específicas de Prisma y pooling. No utilizar una variable de sesión persistente que pueda filtrarse entre conexiones reutilizadas.
- Aislar caché, archivos, búsquedas, eventos y tareas en segundo plano. Claves mínimas de caché: tenant, tienda, versión de tema, ruta y variantes relevantes de idioma/moneda.
- Administradores globales con permisos separados y auditoría; acceso de soporte limitado y trazable.
- Pruebas obligatorias de acceso cruzado a productos, pedidos, imágenes privadas, revisiones de temas y previews.
- No registrar credenciales ni datos sensibles; gestionar secretos fuera del código.

## 6. Onboarding y dominios

1. Registro y verificación de identidad.
2. Creación de organización y tienda, giro, país, idioma, moneda y zona horaria.
3. Provisionamiento transaccional: tenant, membership de propietario, configuración inicial y tema predeterminado. Reintentos idempotentes.
4. Carga de logo y personalización de branding.
5. Alta de productos, variantes e inventario.
6. Configuración de medios de pago, impuestos y entrega.
7. Validación previa a publicación; activación de subdominio.
8. Operación y consulta de métricas.

Rutas ilustrativas (no confirman disponibilidad de dominio): `vendelier.com`, `studio.vendelier.com`, `control.vendelier.com`, `api.vendelier.com`, `empresa.vendelier.com`. Dominios propios en fase comercial con verificación DNS, TLS, unicidad y prevención de secuestro de dominios. Rechazar hosts desconocidos; reservar nombres internos; confiar en cabeceras de proxy solo bajo configuración explícita.

## 7. Vendelier Studio

| Módulo | Alcance inicial |
|---|---|
| Dashboard | Ventas, pedidos, alertas y métricas básicas |
| Productos | CRUD, borradores, variantes, imágenes, categorías, colecciones |
| Inventario | SKU, stock, ajustes y movimientos |
| Pedidos | Consulta, estados, preparación, cancelaciones y reembolsos según proveedor |
| Clientes | Contacto, direcciones e historial con permisos |
| Descuentos | Cupones básicos con reglas verificadas en servidor |
| Analíticas | Ventas, productos más vendidos, pedidos y períodos |
| Tienda online | Estado de publicación, navegación, páginas y configuración |
| Diseño | Editor de temas, branding, secciones, bloques y preview |
| Contenido | Banners, textos, enlaces, páginas y recursos multimedia |
| Dominios | Subdominio inicial; dominio propio en fase posterior |
| Configuración | Usuarios, roles, pagos, entregas, moneda y políticas |
| Suscripción | Plan, capacidades y límites; cobro automatizado en fase comercial |

Todo módulo deberá tener estados vacíos, paginación cuando aplique, permisos, validación, manejo de errores y pruebas de aislamiento. Los pedidos personalizados y las cotizaciones serán capacidades optativas, no campos obligatorios de todos los comercios.

## 8. Vendelier Store y motor comercial

Páginas: inicio, catálogo, categorías y colecciones, búsqueda, detalle de producto, carrito, checkout, confirmación, cuenta e historial de pedidos, contacto y políticas. Compra como invitado cuando corresponda. SEO por tienda y producto, URLs canónicas, sitemap, metadatos, accesibilidad y rendimiento móvil.

Los productos deberán usar opciones genéricas, no un esquema fijo por industria. Moda utiliza talla/color; electrónica capacidad/modelo; muebles material/dimensiones; personalización texto o archivos mediante módulos adicionales. Mantener las opciones que generan variantes separadas de atributos informativos y de campos personalizados de pedidos.

### 8.1. Flujo de compra

1. El storefront consulta catálogo público y disponibilidad de su tienda.
2. Agrega variantes al carrito utilizando APIs de Vendelier.
3. El backend recalcula precio, moneda, descuentos, envío, impuestos y stock.
4. Crea pedido o intento de checkout con una estrategia explícita de reserva de inventario y expiración.
5. El proveedor procesa el pago, preferentemente con interfaz alojada o tokenizada.
6. Un webhook firmado y deduplicado confirma el resultado; no confiar en redirecciones de éxito como confirmación de pago.
7. Se actualizan pedido, pago e inventario transaccionalmente y se notifican comprador y comercio.
8. Cancelación, devolución y reembolso deben registrar eventos y restaurar stock de acuerdo con reglas comerciales.

Importes en unidades monetarias menores o decimal exacto según moneda; nunca floats para contabilidad. Guardar instantáneas de precio y descripción de las partidas del pedido. Separar estados de pedido, pago y cumplimiento. Prevenir sobreventa mediante concurrencia y reservas comprobadas.

## 9. Vendelier Theme Engine — decisión estratégica

### 9.1. ¿Podemos utilizar el mismo motor que Shopify?

Liquid es un lenguaje de plantillas creado por Shopify, cuya implementación original en Ruby está publicada bajo licencia MIT. LiquidJS es una implementación JavaScript/TypeScript del lenguaje, también MIT, adecuada al stack Node.js de Vendelier.

Shopify utiliza extensiones propias de Liquid, un modelo de datos comercial y un editor visual que no se obtienen instalando LiquidJS. Vendelier deberá implementar su propio contrato de temas: objetos, filtros, etiquetas, recursos, secciones, bloques, validación, publicación y APIs de interacción. La compatibilidad inicial será con el lenguaje base y el sistema de temas de Vendelier, **no con todos los temas de Shopify**. No copiar temas comerciales sin permiso o licencia adecuada.

LiquidJS renderiza plantillas existentes; no genera automáticamente diseños ni aporta un editor visual. El generador de temas y el editor serán capas propias sobre el renderer.

### 9.2. Arquitectura del renderer

```mermaid
flowchart TD
    REQ[Solicitud HTTP] --> TENANT[Resolver tenant y tienda]
    TENANT --> ROUTE[Resolver tipo de página]
    ROUTE --> DATA[Consultar DTOs públicos del Commerce Engine]
    ROUTE --> REV[Resolver revisión publicada]
    REV --> CONFIG[Validar configuración JSON]
    CONFIG --> REG[Resolver layouts, secciones y bloques]
    DATA --> CTX[Contexto Liquid seguro]
    REG --> RENDER[LiquidJS Renderer]
    CTX --> RENDER
    RENDER --> HTML[HTML SSR + assets autorizados]
    HTML --> CLIENT[Comprador]
    CLIENT --> API[API de carrito y checkout]
```

- Next.js/React se mantiene en Web, Control y Studio, incluida la edición de temas.
- El storefront Liquid se sirve como HTML renderizado en servidor mediante una ruta que devuelva una respuesta HTML o mediante el backend. No se debe asumir que un componente React puede hidratar arbitrariamente un documento HTML completo generado por Liquid.
- JavaScript cliente controlado por Vendelier aporta carrito, selectores de variantes, búsqueda y acciones interactivas. El checkout crítico puede ser una interfaz React independiente y controlada por la plataforma.
- CSS y JS del tema son activos versionados. El navegador no accede a secretos, Prisma ni credenciales de servicios.
- El resolver de rutas debe devolver códigos HTTP correctos, gestionar SEO y diferenciar borrador de contenido publicado.
- Un único renderer central; sin despliegues por tienda.

### 9.3. Estructura de un tema Vendelier

Inspirada en los conceptos de Shopify Online Store 2.0, pero con contrato propio.

```text
themes/atelier/
├── theme.json                 # Identidad, versión, compatibilidad
├── layout/
│   └── theme.liquid
├── templates/
│   ├── index.json
│   ├── product.json
│   ├── collection.json
│   ├── search.json
│   ├── cart.json
│   └── page.json
├── sections/
│   ├── header.liquid
│   ├── header.schema.json
│   ├── hero.liquid
│   ├── hero.schema.json
│   ├── featured-products.liquid
│   ├── featured-products.schema.json
│   ├── product-main.liquid
│   └── footer.liquid
├── blocks/
│   ├── heading.liquid
│   ├── button.liquid
│   └── image.liquid
├── snippets/
│   ├── product-card.liquid
│   └── price.liquid
├── config/
│   ├── settings.schema.json
│   └── settings.defaults.json
├── assets/
│   ├── theme.css
│   └── theme.js
└── locales/
    ├── es.json
    └── en.json
```

Los archivos `.schema.json` separados son una decisión de Vendelier para simplificar la validación y edición; Shopify suele definir esquemas de secciones mediante etiquetas Liquid propias. Se podrá crear un importador o formato alternativo más adelante.

### 9.4. Manifest, plantillas y esquema

`theme.json`:

```json
{
  "id": "atelier",
  "name": "Atelier",
  "version": "1.0.0",
  "engineVersion": "1",
  "defaultLocale": "es",
  "supportedTemplates": ["index", "product", "collection", "cart", "page", "search"]
}
```

`templates/index.json`:

```json
{
  "layout": "theme",
  "sections": {
    "hero_01": {
      "type": "hero",
      "settings": {
        "title": "Descubre nuestra colección",
        "buttonText": "Comprar ahora",
        "buttonUrl": "/collections/all"
      }
    },
    "featured_01": {
      "type": "featured-products",
      "settings": {
        "title": "Productos destacados",
        "collectionId": "all",
        "limit": 8
      }
    }
  },
  "order": ["hero_01", "featured_01"]
}
```

`sections/hero.schema.json`:

```json
{
  "name": "Hero principal",
  "settings": [
    { "id": "title", "type": "text", "label": "Título", "default": "Nueva colección" },
    { "id": "image", "type": "image_picker", "label": "Imagen principal" },
    { "id": "buttonText", "type": "text", "label": "Texto del botón" },
    { "id": "buttonUrl", "type": "url", "label": "Destino" },
    { "id": "alignment", "type": "select", "options": ["left", "center", "right"], "default": "left" }
  ]
}
```

El editor genera formularios desde estos esquemas; cada sección tiene un ID estable, configuración validada y posición explícita. Se soportarán tipos text, rich_text sanitizado, color, imagen, URL, select, boolean, range, product_picker y collection_picker. Añadir bloques y presets de manera incremental.

`sections/hero.liquid`:

```liquid
<section class="hero hero--{{ section.settings.alignment | escape }}">
  {% if section.settings.image %}
    <img src="{{ section.settings.image | image_url: 1600 | escape }}"
         alt="{{ section.settings.title | escape }}" loading="eager">
  {% endif %}
  <h1>{{ section.settings.title | escape }}</h1>
  {% if section.settings.buttonUrl %}
    <a href="{{ section.settings.buttonUrl | safe_url | escape }}">
      {{ section.settings.buttonText | escape }}
    </a>
  {% endif %}
</section>
```

Los filtros `image_url` y `safe_url` son contratos que Vendelier debe implementar y probar. El primero resuelve imágenes públicas autorizadas; el segundo valida esquema y destino según política. El filtro `escape` no sustituye la validación contextual de URLs ni la sanitización de HTML.

### 9.5. Contrato público de objetos Liquid

| Objeto | Contenido autorizado |
|---|---|
| `shop` | Nombre, moneda, idioma, URL, datos públicos |
| `settings` | Tokens visuales y configuraciones validadas |
| `product` | Producto público, variantes, precio y disponibilidad |
| `collection` | Colección y productos paginados |
| `collections` | Referencias públicas de colecciones permitidas |
| `cart` | Resumen del carrito de la sesión autorizada |
| `section`, `block` | Identificador y configuración validada |
| `request`, `routes` | Ruta pública, idioma y destinos permitidos |
| `customer` | Si se habilita, datos mínimos de la sesión autenticada |
| `page` | Contenido y metadatos públicos |

Filtros propios candidatos: `money`, `image_url`, `asset_url`, `safe_url`, `t` (traducción), `product_url` y filtros de formato. Etiquetas opcionales: `section`, `render_section` y `paginate`, solo cuando exista necesidad y una especificación verificable. LiquidJS ya implementa etiquetas y filtros del lenguaje base; no reimplementar los existentes sin motivo.

Los objetos son DTOs explícitos, serializables y limitados. Nunca exponer modelos Prisma completos, métodos de servicio, tokens, claves, datos de otros tenants ni funciones arbitrarias. Las colecciones se cargan por el backend con límites; la plantilla no ejecuta consultas de base de datos.

### 9.6. Ejemplo de integración LiquidJS

Instalación en el paquete del renderer: `pnpm --filter @vendelier/theme-engine add liquidjs` (ajustar al nombre real del paquete).

```ts
import { Liquid } from 'liquidjs';

// Ejemplo conceptual para una versión instalada que soporte estas opciones.
// El mapa contiene únicamente archivos de la versión autorizada del tema.
const engine = new Liquid({
  templates: authorizedTemplates,
  ownPropertyOnly: true,
  strictFilters: true,
  strictVariables: true,
  parseLimit: 100_000,
  renderLimit: 250,
  memoryLimit: 1_000_000,
});

engine.registerFilter('money', formatMoney);
engine.registerFilter('image_url', resolvePublicImage);
engine.registerFilter('safe_url', validatePublicUrl);

const html = await engine.parseAndRender(
  authorizedTemplateSource,
  publicLiquidContext,
);
```

El ejemplo no es una implementación completa. `authorizedTemplates`, `authorizedTemplateSource`, `publicLiquidContext` y las funciones de filtros son dependencias propias. Verificar la semántica y unidades de los límites en la versión fijada y calibrarlos con pruebas de carga. Resolver opcionales explícitamente para compatibilidad con `strictVariables`. Añadir políticas de escape, cuotas, timeout externo y aislamiento de ejecución según el modelo de amenazas. Las opciones de la biblioteca por sí solas no constituyen un sandbox completo.

### 9.7. Persistencia, borradores y publicación

| Entidad | Campos conceptuales |
|---|---|
| Theme | id, slug, nombre, propietario, estado |
| ThemeVersion | themeId, versión, engineVersion, manifest, checksum, assetPrefix |
| StoreTheme | tenantId, storeId, themeVersionId, publishedRevisionId |
| ThemeRevision | tenantId, storeThemeId, config JSONB, estado, autor, fecha |
| MediaAsset | tenantId o recurso global aprobado, key, tipo, tamaño, checksum |

Las versiones de código del tema son inmutables. Los tenants editan su configuración en revisiones separadas. Publicación atómica: validar manifest y configuración, comprobar referencias a recursos, crear o congelar revisión, actualizar el puntero publicado e invalidar caché. La reversión cambia el puntero a una revisión válida anterior. Usar control de concurrencia optimista para evitar sobrescrituras durante la edición.

### 9.8. Editor visual

Studio incluirá un editor React con tres áreas: árbol de secciones/bloques, preview responsive y formulario de propiedades derivado del esquema.

```text
┌────────────────────────────────────────────────────┐
│ Tema Atelier        Desktop / Mobile      Publicar │
├─────────────┬───────────────────────┬──────────────┤
│ Secciones   │ Vista previa real     │ Propiedades  │
│ Header      │                       │ Título       │
│ Hero        │ Storefront LiquidJS  │ Imagen       │
│ Colecciones │                       │ Botón        │
│ Productos   │                       │ Alineación   │
│ Footer      │                       │ Colores      │
└─────────────┴───────────────────────┴──────────────┘
```

- MVP: un tema propio, edición de colores y fuentes, orden de secciones, campos configurables, borrador, preview y publicación.
- Fase comercial: varios temas, bloques, historial, rollback y presets para giros.
- Fase avanzada: drag and drop, edición contextual, biblioteca de bloques, herramientas de desarrollo, temas privados y marketplace.
- Preview servido por el mismo renderer que producción, en un origen aislado, con acceso temporal autorizado y sin indexación ni caché pública. Validar mensajes `postMessage` por origen y formato; no compartir credenciales de Studio con el documento del tema.
- La edición de código, temas subidos por terceros y scripts arbitrarios se excluyen del MVP. No implementar una falsa compatibilidad con Shopify.

### 9.9. Seguridad y rendimiento de temas

1. MVP solo con código de temas propio y revisado. Comerciantes editan datos, no código ejecutable.
2. Carga de plantillas desde mapa o filesystem virtual restringido a la versión autorizada; no acceso arbitrario al filesystem ni a la red desde filtros.
3. DTOs planos, lista de filtros/etiquetas permitidos, límites de tamaño, tiempo, memoria, recursión y colecciones. Para código no confiable futuro, evaluar aislamiento de procesos o contenedores y cuotas por tenant.
4. Escapar salidas según contexto HTML, validar URLs y CSS, sanitizar rich text; CSP y recursos permitidos. Liquid no impide por sí mismo XSS: una plantilla puede contener HTML y scripts.
5. Validar importaciones futuras: rutas, tamaños, descompresión, tipos de archivos, licencias y análisis de scripts. No aceptar ZIP sin controles contra traversal y bombas de descompresión.
6. Caché de AST por versión de tema, caché de páginas públicas por tienda/revisión/ruta y dimensiones de personalización; nunca cachear contenido autenticado o de carrito como público. Invalidar ante publicaciones y cambios de catálogo relevantes.
7. CDN para activos versionados, imágenes optimizadas, medición de Core Web Vitals y pruebas de carga representativas.
8. Si falla un tema, mantener última revisión válida o mostrar error seguro; nunca recurrir a datos de otro tenant.

### 9.10. Generador de temas y CLI (evolución)

Crear scaffolding propio con comandos conceptuales `vendelier theme init`, `dev`, `validate`, `preview`, `package` y `publish`. Usar plantillas base versionadas y fixtures sintéticos para desarrollo local. Validar esquemas, rutas, filtros, recursos y compatibilidad. La generación asistida por IA puede añadirse más adelante, produciendo archivos dentro del contrato de Vendelier y pasando validaciones y revisión antes de publicar. No ejecutar automáticamente código generado no revisado.

## 10. Vendelier Control

- Dashboard global: tenants activos, MRR cuando exista cobro, actividad y errores.
- Gestión de empresas, estado, plan, límites y dominios.
- Roles de plataforma diferenciados de roles comerciales.
- Registro de temas y versiones aprobadas.
- Gestión de entitlements y feature flags.
- Soporte con acceso limitado, temporal y auditado.
- Auditoría, estado operativo y consumo de recursos.

## 11. Pagos, suscripciones y operación

Separar dos flujos económicos: pagos de compradores a comerciantes y pagos de comerciantes a Vendelier por el SaaS. Usar cuentas conectadas o mecanismo equivalente según proveedor y validación comercial. No asumir que Vendelier será merchant of record ni custodiar fondos por defecto.

Definir interfaces `PaymentProvider`, `BillingProvider`, `ShippingProvider`, `NotificationProvider` y `StorageProvider` según casos de uso. Validar webhooks con cuerpo original y firma, deduplicar eventos, manejar reintentos y conciliación. Probar sandbox antes de aceptar dinero real. Nunca almacenar PAN o CVV.

El MVP puede utilizar pagos sandbox y tarifas de envío configurables. Antes de una beta con dinero real: validar impuestos, privacidad, políticas de devoluciones, comprobantes/facturación aplicables, obligaciones y disponibilidad de proveedores. CFDI y logística avanzada mediante integraciones posteriores; cumplir requisitos que sean obligatorios desde el lanzamiento real.

## 12. Capacidades adaptativas por tenant

Separar permisos de usuario (RBAC), capacidades comerciales del plan (entitlements), banderas de despliegue (feature flags) y preferencias de tienda. Todas deben validarse en el backend.

Capacidades base: catálogo, inventario, tienda online, pedidos y branding. Optativas: pedidos personalizados, cotizaciones, dominios propios, analíticas avanzadas, automatizaciones, múltiples almacenes y POS.

Los pedidos personalizados pueden comenzar como solicitudes de cotización con campos configurables, adjuntos controlados, estados y conversión a pedido. No introducir campos propios de moda en el núcleo de todos los productos. GG Brand permanece como proyecto independiente; sus necesidades pueden servir de referencia para funcionalidades genéricas.

## 13. Modelo comercial (hipótesis)

| Plan | Precio mensual ilustrativo | Límites y diferenciación a validar |
|---|---:|---|
| Starter | $299 MXN | 100 productos, 2 usuarios, tema base |
| Professional | $599 MXN | 1,000 productos, 5 usuarios, dominio propio, personalización avanzada |
| Business | $999 MXN | 5,000 productos, 15 usuarios, automatizaciones y soporte prioritario |

No son precios definitivos ni promesas de funcionalidades. Validar disposición de pago, costo de soporte, infraestructura, impuestos, costos de transacción y márgenes. La suscripción recurrente es la hipótesis inicial; no implementar marketplace ni comisiones adicionales hasta validar necesidad.

Métricas: MRR, ARR, churn, CAC, LTV, GMV, tasa de activación, tiempo de publicación, conversión de checkout, costo por tenant, tickets de soporte, latencia, errores y porcentaje de publicación exitosa. No confundir GMV con ingresos de Vendelier ni ingresos con utilidad neta.

## 14. Roadmap adaptativo de implementación

Horizonte orientativo: 16 semanas para un MVP demostrativo, dependiente del equipo, alcance y resultados de pruebas. No es un compromiso de fecha. Cada etapa tiene una puerta de salida verificable.

| Semanas | Etapa | Entregable y criterio de avance |
|---|---|---|
| 1–2 | Diseño y spike técnico | PRD, referencias UI, ADRs, prueba LiquidJS SSR + preview + aislamiento y decisión de hosting |
| 3 | Fundaciones | Monorepo, CI, contratos, PostgreSQL, Prisma, entornos reproducibles |
| 4–5 | Núcleo multiempresa | Auth, memberships, RBAC, tenants, onboarding y pruebas negativas de aislamiento |
| 6–8 | Studio y catálogo | Productos, variantes, inventario, multimedia y branding funcionales |
| 9–10 | Store y Theme Engine | Tema Atelier, layouts, secciones JSON, edición, preview, publicación y storefront SSR |
| 11–12 | Motor comercial | Carrito, checkout sandbox, órdenes, descuentos, reservas y notificaciones |
| 13 | Control | Gestión de tenants, capacidades, auditoría y métricas globales básicas |
| 14–16 | QA y release | E2E multiempresa, carga, restauración, seguridad, observabilidad y despliegue demostrativo |

Si el spike de LiquidJS revela problemas de aislamiento, rendimiento o integración SSR, resolverlos antes de fijar el contrato de temas. No desarrollar dos motores de templates en paralelo. Reducir alcance antes de recortar seguridad, integridad de pedidos o aislamiento multiempresa.

### 14.1. Etapas posteriores

| Versión | Objetivo | Alcance |
|---|---|---|
| V1.0 | MVP demostrativo | Commerce Engine, multiempresa, tema base, editor simple y checkout sandbox |
| V1.5 | Beta comercial | Pagos reales, billing, dominio propio, soporte, políticas, monitoreo y restauración |
| V2.0 | Personalización | Varios temas, bloques avanzados, rollback, logística, reportes e integraciones fiscales |
| V3.0 | Ecosistema | CLI, SDK, APIs públicas, webhooks, automatizaciones y marketplace sujeto a demanda |
| V4.0 | Omnicanal | POS, almacenes múltiples, canales externos e internacionalización si se justifica |

### 14.2. Reglas de adaptación del roadmap

- Si los comerciantes no consiguen publicar, priorizar onboarding y editor antes de nuevos módulos.
- Si fallan conversiones, priorizar rendimiento, UX, checkout y métodos de pago antes de marketplace.
- Si se repiten necesidades de un giro, crear una capacidad genérica optativa, no un fork por cliente.
- Si aumentan costos o latencia por tenant, medir cuellos de botella y optimizar consultas, caché y activos antes de separar microservicios.
- Solo abrir código de terceros cuando haya demanda, política de seguridad, revisión y aislamiento adecuados.

## 15. Criterios de aceptación del MVP

- [ ] Dos tenants pueden registrarse y operar de forma independiente con usuarios, catálogos, pedidos y branding distintos.
- [ ] Pruebas negativas confirman que un tenant no accede a recursos, temas o preview de otro.
- [ ] Una tienda se publica en un subdominio sin intervención manual sobre código.
- [ ] Un mismo tema Liquid funciona para dos tiendas con configuraciones diferentes.
- [ ] El comerciante modifica logo, colores, fuentes, contenido y orden de secciones desde Studio.
- [ ] Preview y producción usan el mismo renderer; los borradores nunca son públicos.
- [ ] Una revisión inválida no reemplaza la publicada.
- [ ] Catálogo, variantes, stock, carrito y checkout sandbox completan el flujo de compra.
- [ ] Reintentos de webhooks no duplican pagos, pedidos ni movimientos de stock.
- [ ] Control puede gestionar empresas y capacidades con auditoría.
- [ ] Pruebas de integración, E2E, seguridad y rendimiento tienen resultados documentados.
- [ ] Backups y una restauración de prueba, observabilidad y runbook de errores están disponibles.

Antes de producción comercial, agregar aceptación de pagos reales, cumplimiento aplicable, revisión de seguridad, procedimientos de incidentes, soporte y recuperación.

## 16. Instrucciones para el agente encargado de inicializar el proyecto

1. Leer este documento como propuesta de arquitectura, no como instrucción para implementar todas las versiones simultáneamente.
2. Inspeccionar el repositorio existente, si existe, y documentar decisiones ya adoptadas antes de cambiar tecnologías o estructura.
3. Crear ADRs para multi-tenancy, backend, contratos de temas, ubicación del renderer, pagos y hosting.
4. Ejecutar el spike de LiquidJS: una plantilla, dos tenants con datos y configuraciones diferentes, renderizado SSR, preview aislado y pruebas de caché y seguridad.
5. Inicializar monorepo, lint, formato, typecheck, CI, configuración de entornos y base de datos; no incluir secretos reales.
6. Implementar primero auth, tenant context, RBAC, migraciones y pruebas de aislamiento; después los módulos comerciales según dependencias.
7. Mantener servicios y repositorios separados, contratos tipados, validación en fronteras y eventos con fiabilidad adecuada; evitar código spaghetti, dependencias circulares y lógica de negocio en UI.
8. Crear fixtures para dos comercios sintéticos; no introducir información real de clientes en seeds.
9. Documentar cada módulo, comandos de desarrollo, variables de entorno, migraciones y contratos de API. Definir la aceptación de cada etapa antes de avanzar.
10. No instalar Shopify ni depender de su API para operar Vendelier. LiquidJS es una biblioteca local; los objetos y el editor pertenecen a Vendelier.
11. No mezclar proyectos de clientes independientes con el núcleo de Vendelier. No agregar módulos posteriores sin validar su necesidad.

## 17. Decisiones pendientes y riesgos

| Decisión/riesgo | Acción |
|---|---|
| Compatibilidad con Shopify | Declarar compatibilidad de lenguaje, no de temas completos; pruebas de contrato propio |
| SSR, caché y preview | Spike con HTML completo, SEO, aislamiento, invalidación y navegación |
| Código de terceros | Excluir del MVP; definir aislamiento y revisión antes de habilitarlo |
| Backend y hosting | Confirmar NestJS/Fastify, recursos y modelo de ejecución con pruebas |
| Pagos y responsabilidad legal | Validar proveedor, disponibilidad, tarifas y obligaciones antes de beta |
| Complejidad del alcance | Priorizar un tema y un flujo de compra, con puertas de salida |
| Branding definitivo | Adjuntar logos y tokens oficiales al repo cuando estén aprobados |
| Monetización | Entrevistas, costos reales y pruebas de disposición de pago |

## 18. Referencias técnicas

Consultadas el 24 de noviembre de 2026 para verificar Liquid y la arquitectura de temas. Las demás decisiones son propuestas de diseño para Vendelier, no afirmaciones sobre la infraestructura interna de Shopify.

- Shopify Liquid (referencia y extensiones de la plataforma): https://shopify.dev/docs/api/liquid
- Liquid original, código y licencia MIT: https://github.com/Shopify/liquid
- LiquidJS, documentación: https://liquidjs.com/
- LiquidJS, código y licencia MIT: https://github.com/harttle/liquidjs
- Diferencias de compatibilidad: https://liquidjs.com/tutorials/differences.html
- Opciones del renderer: https://liquidjs.com/api/interfaces/LiquidOptions.html
- Modelo de seguridad LiquidJS: https://liquidjs.com/tutorials/security-model.html
- Arquitectura de temas Shopify: https://shopify.dev/docs/storefronts/themes/architecture
- Plantillas JSON: https://shopify.dev/docs/storefronts/themes/architecture/templates/json-templates
- Secciones y bloques: https://shopify.dev/docs/storefronts/themes/best-practices/templates-sections-blocks

---

**Principio rector:** construir una plataforma capaz de generar y operar tiendas, no una tienda que se replica manualmente. LiquidJS es la capa de presentación; Vendelier conserva el control del motor comercial, la seguridad y la experiencia de sus comerciantes.
