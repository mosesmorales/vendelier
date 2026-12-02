import type { ServerResponse } from "node:http";
import { Logger, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@vendelier/database";
import { renderAtelierPage, type ProductInput, type ThemeConfig } from "@vendelier/theme-engine";
import { isUUID } from "class-validator";
import type { normalizeAppearance } from "./appearance.js";
import { productInclude } from "./views.js";

export type AtelierTemplate = "index" | "product";

export interface RenderedPage {
  html: string;
  styleHash: string;
  preview: boolean;
}

interface RenderOptions {
  template: AtelierTemplate;
  productId?: string;
  theme: ReturnType<typeof normalizeAppearance>;
  config: ThemeConfig;
  /** Draft rendering for the editor (private, sandboxed) instead of the public storefront. */
  preview: boolean;
}

const COLLECTION_LIMIT = 24;
const logger = new Logger("Theme");

/** Same-site URLs of the surface being rendered. The storefront and the editor preview share one renderer. */
function surface(tenantSlug: string, preview: boolean) {
  const slug = encodeURIComponent(tenantSlug);
  if (preview) {
    return {
      home: "/api/studio/theme/preview?template=index",
      mediaBase: "/api/studio/media",
      product: (id: string) => `/api/studio/theme/preview?template=product&productId=${encodeURIComponent(id)}`,
    };
  }
  return {
    home: `/api/store/${slug}/atelier`,
    mediaBase: `/api/store/${slug}/media`,
    product: (id: string) => `/api/store/${slug}/atelier/products/${encodeURIComponent(id)}`,
  };
}

type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

function productInput(product: ProductRow, urls: ReturnType<typeof surface>): ProductInput {
  const imageUrl = (id: string | null) => (id ? `${urls.mediaBase}/${encodeURIComponent(id)}` : null);
  return {
    id: product.id,
    name: product.name,
    description: product.description,
    sku: product.sku,
    priceCents: product.priceCents,
    available: product.stock > 0,
    imageUrl: imageUrl(product.imageId),
    url: urls.product(product.id),
    options: product.options.map((option) => ({ name: option.name, values: option.values.map((value) => value.value) })),
    variants: product.variants.map((variant) => ({
      id: variant.id,
      title: variant.title,
      sku: variant.sku,
      priceCents: variant.priceCents,
      available: variant.stock > 0,
    })),
  };
}

export async function renderTenantPage(
  tx: Prisma.TransactionClient,
  tenant: { id: string; slug: string },
  options: RenderOptions,
): Promise<RenderedPage> {
  const urls = surface(tenant.slug, options.preview);
  const rows = await tx.product.findMany({
    where: { tenantId: tenant.id },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    include: productInclude,
    take: COLLECTION_LIMIT,
  });

  let current: ProductRow | undefined;
  if (options.template === "product") {
    const requested = options.productId?.toLowerCase();
    // Without an explicit product the editor previews the first one; the storefront always needs a valid id.
    if (requested === undefined && options.preview) {
      current = rows[0];
    } else if (requested !== undefined && isUUID(requested)) {
      current =
        rows.find((row) => row.id === requested) ??
        (await tx.product.findFirst({ where: { tenantId: tenant.id, id: requested }, include: productInclude })) ??
        undefined;
    }
    if (!current) {
      throw new NotFoundException("Product not found.");
    }
  }

  const imageUrl = (id: string | null) => (id ? `${urls.mediaBase}/${encodeURIComponent(id)}` : null);
  const { html, styleHash, failures } = await renderAtelierPage({
    template: options.template,
    config: options.config,
    shop: {
      name: options.theme.displayName,
      logoUrl: imageUrl(options.theme.logoId),
      bannerUrl: imageUrl(options.theme.bannerId),
      catalogUrl: `/tiendas/${encodeURIComponent(tenant.slug)}`,
      homeUrl: urls.home,
    },
    light: options.theme.light,
    dark: options.theme.dark,
    products: rows.map((row) => productInput(row, urls)),
    ...(current ? { product: productInput(current, urls) } : {}),
    mediaBase: urls.mediaBase,
    preview: options.preview,
  });
  if (failures.length > 0) {
    // Section messages describe theme code only; they never include tenant data.
    logger.warn(`Theme sections failed to render: ${failures.map((item) => `${item.type} (${item.message})`).join(", ")}`);
  }
  return { html, styleHash, preview: options.preview };
}

export function respondWithAtelier(response: ServerResponse, page: RenderedPage) {
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Cache-Control", page.preview ? "private, no-store" : "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Robots-Tag", "noindex, nofollow");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Content-Security-Policy", [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "img-src 'self'",
    `style-src 'sha256-${page.styleHash}'`,
    page.preview ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
    // No scripts can run (default-src none, no allow-scripts); same-origin only lets the preview load tenant media with the session cookie.
    ...(page.preview ? ["sandbox allow-same-origin"] : []),
  ].join("; "));
  return page.html;
}
