"use client";

import {
  api,
  storeCollectionUrl,
  storeMediaUrl,
  storeUrl,
  type AppearanceTheme,
  type StoreCollections,
  type Tenant,
} from "@vendelier/api-client";
import { appearanceStyle, MediaImage, SkipLink } from "@vendelier/ui";
import { ArrowLeft, ChevronLeft, ChevronRight, ShoppingBag, Store as StoreIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

/** Header and theme wrapper for the standalone store pages (product and collection). */
export function StoreShell({
  slug,
  tenant,
  theme,
  cartCount,
  children,
}: {
  slug: string;
  tenant?: Tenant;
  theme?: AppearanceTheme | null;
  cartCount: number;
  children: ReactNode;
}) {
  const storeName = theme?.displayName ?? tenant?.name ?? "Tienda";
  return (
    <div data-tenant-theme={theme ? "" : undefined} style={theme ? appearanceStyle(theme) : undefined} className="min-h-screen bg-background text-foreground">
      <div className="relative z-30"><SkipLink /></div>
      <header className="sticky top-0 z-20 border-b border-border/70 bg-surface">
        <div className="mx-auto flex max-w-[86rem] items-center justify-between gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
          <Link href={storeUrl(slug)} className="flex min-w-0 items-center gap-3 rounded-sm">
            {theme?.logoId ? (
              <MediaImage src={storeMediaUrl(slug, theme.logoId)} className="size-9 rounded-md md:size-10" alt="" sizes="40px" fit="contain" />
            ) : (
              <span className="grid size-9 shrink-0 place-items-center rounded-md bg-inset text-foreground"><StoreIcon aria-hidden="true" size={18} /></span>
            )}
            <span className="min-w-0">
              <span className="block truncate text-base leading-tight font-semibold tracking-tight md:text-lg">{storeName}</span>
              <span className="inline-flex items-center gap-1 text-xs text-muted"><ArrowLeft aria-hidden="true" size={12} /> Volver a la tienda</span>
            </span>
          </Link>
          <Link
            href={`${storeUrl(slug)}#carrito`}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border/70 px-2.5 py-2 text-xs font-semibold text-foreground hover:bg-inset md:min-h-10 md:px-3"
            aria-label={`Carrito (${cartCount})`}
          >
            <ShoppingBag aria-hidden="true" size={16} />
            <span>Carrito</span>
            <span className="inline-grid min-h-5 min-w-5 place-items-center rounded-full bg-inset px-1 text-[11px] tabular-nums" aria-hidden="true">{cartCount}</span>
          </Link>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-[86rem] scroll-mt-24 px-4 py-4 sm:px-6 md:py-6 lg:px-8">
        {children}
      </main>
    </div>
  );
}

/** Links to the store collections; renders nothing while loading, on error or without collections. */
export function CollectionNav({ slug, current }: { slug: string; current?: string }) {
  const [collections, setCollections] = useState<StoreCollections["collections"]>([]);

  useEffect(() => {
    const controller = new AbortController();
    api.storeCollections(slug, controller.signal)
      .then((data) => setCollections(data.collections.filter((collection) => collection.productCount > 0)))
      .catch(() => setCollections([]));
    return () => controller.abort();
  }, [slug]);

  if (collections.length === 0) return null;
  return (
    <nav aria-label="Colecciones" className="mb-4 min-w-0">
      <ul className="flex min-w-0 gap-2 overflow-x-auto pb-1">
        {collections.map((collection) => {
          const active = collection.handle === current;
          return (
            <li key={collection.handle} className="shrink-0">
              <Link
                href={storeCollectionUrl(slug, collection.handle)}
                aria-current={active ? "page" : undefined}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm ${active ? "border-foreground bg-foreground text-background" : "border-border/70 hover:bg-inset"}`}
              >
                {collection.title}
                <span className={`text-xs tabular-nums ${active ? "opacity-80" : "text-muted"}`}>{collection.productCount}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Page numbers to show: always first, last and the neighbours of the current page. */
export function pageItems(page: number, pageCount: number): (number | "gap")[] {
  const pages = new Set([1, pageCount, page - 1, page, page + 1].filter((value) => value >= 1 && value <= pageCount));
  const sorted = [...pages].sort((a, b) => a - b);
  return sorted.flatMap((value, index) => (index > 0 && value - sorted[index - 1] > 1 ? ["gap" as const, value] : [value]));
}

export function Pagination({ page, pageCount, hrefFor }: { page: number; pageCount: number; hrefFor: (page: number) => string }) {
  if (pageCount <= 1) return null;
  const item = "inline-grid min-h-10 min-w-10 place-items-center rounded-lg px-2 text-sm tabular-nums";
  return (
    <nav aria-label="Paginación" className="mt-6 flex flex-wrap items-center justify-center gap-1">
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} className={`${item} gap-1 hover:bg-inset`} rel="prev"><ChevronLeft aria-hidden="true" size={16} /> Anterior</Link>
      ) : (
        <span className={`${item} gap-1 text-muted opacity-50`} aria-disabled="true"><ChevronLeft aria-hidden="true" size={16} /> Anterior</span>
      )}
      {pageItems(page, pageCount).map((value, index) =>
        value === "gap" ? (
          <span key={`gap-${index}`} className={`${item} text-muted`} aria-hidden="true">…</span>
        ) : (
          <Link
            key={value}
            href={hrefFor(value)}
            aria-label={`Página ${value}`}
            aria-current={value === page ? "page" : undefined}
            className={`${item} ${value === page ? "bg-foreground font-semibold text-background" : "hover:bg-inset"}`}
          >
            {value}
          </Link>
        ),
      )}
      {page < pageCount ? (
        <Link href={hrefFor(page + 1)} className={`${item} gap-1 hover:bg-inset`} rel="next">Siguiente <ChevronRight aria-hidden="true" size={16} /></Link>
      ) : (
        <span className={`${item} gap-1 text-muted opacity-50`} aria-disabled="true">Siguiente <ChevronRight aria-hidden="true" size={16} /></span>
      )}
    </nav>
  );
}
