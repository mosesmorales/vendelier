"use client";

import {
  api,
  collectionPageSize,
  errorMessage,
  storeCollectionUrl,
  storeProductUrl,
  storeUrl,
  type StoreCollectionPage,
} from "@vendelier/api-client";
import { Notice, panelClass, secondaryClass } from "@vendelier/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ProductCard } from "../../catalogue";
import { CollectionNav, Pagination, StoreShell } from "../../store-shell";
import { lineKey, useCart } from "../../use-cart";

export function CollectionPage({ slug, handle, page }: { slug: string; handle: string; page: number }) {
  const router = useRouter();
  const [data, setData] = useState<StoreCollectionPage>();
  const [error, setError] = useState("");
  const products = useMemo(() => data?.products ?? [], [data]);
  const { quantities, adjust, availableToAdd } = useCart(slug, products);
  const cartCount = Object.values(quantities).reduce((sum, quantity) => sum + quantity, 0);

  useEffect(() => {
    const controller = new AbortController();
    api.storeCollection(slug, handle, { page, pageSize: collectionPageSize }, controller.signal).then(setData).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setError(errorMessage(cause, "No pudimos cargar esta colección.", {
        404: "Esta colección no existe o la tienda aún no ha publicado su catálogo.",
      }));
    });
    return () => controller.abort();
  }, [slug, handle, page]);

  useEffect(() => {
    if (data) document.title = `${data.collection.title} · ${data.theme?.displayName ?? data.tenant.name}`;
  }, [data]);

  const pageCount = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const first = data ? (data.page - 1) * data.pageSize + 1 : 0;
  const last = data ? first + data.products.length - 1 : 0;

  return (
    <StoreShell slug={slug} tenant={data?.tenant} theme={data?.theme} cartCount={cartCount}>
      <CollectionNav slug={slug} current={handle} />
      {!data && !error && <p role="status" className={panelClass}>Cargando colección…</p>}
      {error && (
        <div className="grid justify-items-start gap-3">
          <Notice kind="error">{error}</Notice>
          <Link href={storeUrl(slug)} className={secondaryClass}>Ver todo el catálogo</Link>
        </div>
      )}
      {data && (
        <section aria-labelledby="collection-title">
          <div className="mb-4 grid gap-1">
            <h1 id="collection-title" className="text-2xl font-semibold tracking-tight">{data.collection.title}</h1>
            {data.collection.description && <p className="max-w-prose text-sm leading-relaxed text-muted">{data.collection.description}</p>}
            <p className="text-xs text-muted tabular-nums" role="status">
              {data.total === 0
                ? "Sin productos"
                : data.products.length === 0
                  ? `${data.total} ${data.total === 1 ? "producto" : "productos"}`
                  : `${first}–${last} de ${data.total} ${data.total === 1 ? "producto" : "productos"}`}
            </p>
          </div>
          {data.products.length > 0 ? (
            <ul className="grid min-w-0 gap-x-3 gap-y-4 min-[360px]:grid-cols-2 md:grid-cols-3 md:gap-x-4 lg:grid-cols-4 lg:gap-x-5 lg:gap-y-6">
              {data.products.map((product) => {
                const variant = product.variants.find((candidate) => candidate.stock > 0) ?? product.variants[0];
                return (
                  <ProductCard
                    key={product.id}
                    slug={slug}
                    product={product}
                    href={storeProductUrl(slug, product.handle)}
                    disabled={availableToAdd(product, variant) === 0}
                    onAdd={() => {
                      // Products with variants need a choice: open their page instead of guessing one.
                      if (product.variants.length > 0) {
                        router.push(storeProductUrl(slug, product.handle));
                        return;
                      }
                      adjust(lineKey(product.id), product.stock, (quantity) => quantity + 1);
                    }}
                  />
                );
              })}
            </ul>
          ) : (
            <div className="grid justify-items-start gap-3 py-5 text-sm text-muted">
              <p>{data.total === 0 ? "Esta colección aún no tiene productos." : "Esta página no tiene productos."}</p>
              {data.total > 0 && <Link href={storeCollectionUrl(slug, handle)} className={secondaryClass}>Ir a la primera página</Link>}
            </div>
          )}
          <Pagination page={data.page} pageCount={pageCount} hrefFor={(target) => storeCollectionUrl(slug, handle, target)} />
        </section>
      )}
    </StoreShell>
  );
}
