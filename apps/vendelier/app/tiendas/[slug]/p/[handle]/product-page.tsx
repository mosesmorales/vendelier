"use client";

import { api, errorMessage, storeUrl, type ProductVariant, type StoreProductPage } from "@vendelier/api-client";
import { Notice, panelClass, secondaryClass } from "@vendelier/ui";
import { ShoppingBag } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ProductDetail } from "../../purchase-panel";
import { CollectionNav, StoreShell } from "../../store-shell";
import { lineKey, useCart } from "../../use-cart";

export function ProductPage({ slug, handle }: { slug: string; handle: string }) {
  const [data, setData] = useState<StoreProductPage>();
  const [error, setError] = useState("");
  const [variantId, setVariantId] = useState<string>();
  const [added, setAdded] = useState(0);
  const products = useMemo(() => (data ? [data.product] : []), [data]);
  // Only this product is known here, so the cart keeps (and never reconciles) the other lines.
  const { quantities, adjust, availableToAdd } = useCart(slug, products);
  const cartCount = Object.values(quantities).reduce((sum, quantity) => sum + quantity, 0);

  useEffect(() => {
    const controller = new AbortController();
    api.storeProduct(slug, handle, controller.signal).then(setData).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setError(errorMessage(cause, "No pudimos cargar este producto.", {
        404: "Este producto no existe o la tienda aún no ha publicado su catálogo.",
      }));
    });
    return () => controller.abort();
  }, [slug, handle]);

  useEffect(() => {
    if (data) document.title = `${data.product.name} · ${data.theme?.displayName ?? data.tenant.name}`;
  }, [data]);

  const product = data?.product;
  const variant: ProductVariant | undefined = product && product.variants.length > 0
    ? product.variants.find((candidate) => candidate.id === variantId) ??
      product.variants.find((candidate) => candidate.stock > 0) ??
      product.variants[0]
    : undefined;

  return (
    <StoreShell slug={slug} tenant={data?.tenant} theme={data?.theme} cartCount={cartCount}>
      {!data && !error && <p role="status" className={panelClass}>Cargando producto…</p>}
      {error && (
        <div className="grid justify-items-start gap-3">
          <Notice kind="error">{error}</Notice>
          <Link href={storeUrl(slug)} className={secondaryClass}>Ver el catálogo</Link>
        </div>
      )}
      {product && (
        <>
          <CollectionNav slug={slug} />
          <div className={`${panelClass} mx-auto max-w-2xl`}>
            <ProductDetail
              slug={slug}
              product={product}
              selectedVariant={variant}
              onSelectVariant={setVariantId}
              maxQuantity={availableToAdd(product, variant)}
              disabled={false}
              headingLevel={1}
              onAdd={(quantity) => {
                adjust(lineKey(product.id, variant?.id), variant ? variant.stock : product.stock, (current) => current + quantity);
                setAdded((count) => count + quantity);
              }}
            />
            <p role="status" className="mt-4 empty:hidden">
              {added > 0 && (
                <span className="flex flex-wrap items-center gap-3 text-sm">
                  <span>Agregaste {added} {added === 1 ? "unidad" : "unidades"} al carrito.</span>
                  <Link href={`${storeUrl(slug)}#carrito`} className={`${secondaryClass} gap-1.5`}>
                    <ShoppingBag aria-hidden="true" size={15} /> Ir al carrito
                  </Link>
                </span>
              )}
            </p>
          </div>
        </>
      )}
    </StoreShell>
  );
}
