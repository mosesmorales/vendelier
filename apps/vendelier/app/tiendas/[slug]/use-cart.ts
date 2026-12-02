"use client";

import type { Product, ProductVariant } from "@vendelier/api-client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { CartLine } from "./purchase-panel";

export const maxDistinctProducts = 50;
export const maxQuantityPerProduct = 100;

type Quantities = Record<string, number>;

export function maxOrderQuantity(stock: number) {
  return Math.min(stock, maxQuantityPerProduct);
}

export function lineKey(productId: string, variantId?: string) {
  return `${productId}:${variantId ?? ""}`;
}

export function cartStorageKey(slug: string) {
  return `vendelier:cart:${slug}`;
}

function parseCart(raw: string | null): Quantities {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, number] =>
        typeof entry[1] === "number" && Number.isInteger(entry[1]) && entry[1] > 0,
      ),
    );
  } catch {
    return {};
  }
}

function loadStoredCart(slug: string): Quantities {
  if (typeof window === "undefined") return {};
  try {
    return parseCart(window.localStorage.getItem(cartStorageKey(slug)));
  } catch {
    return {};
  }
}

function saveStoredCart(slug: string, quantities: Quantities) {
  if (typeof window === "undefined") return;
  try {
    if (Object.keys(quantities).length === 0) {
      window.localStorage.removeItem(cartStorageKey(slug));
    } else {
      window.localStorage.setItem(cartStorageKey(slug), JSON.stringify(quantities));
    }
  } catch {
    // Cuota llena o modo privado: el carrito sigue funcionando en memoria.
  }
}

function sameCart(a: Quantities, b: Quantities) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

/** Todas las líneas posibles de un catálogo: una por variante, o una por producto sin variantes. */
interface SellableLine {
  key: string;
  product: Product;
  variant?: ProductVariant;
  stock: number;
}

function sellableLines(products: Product[]): SellableLine[] {
  const lines: SellableLine[] = [];
  for (const product of products) {
    if (product.variants.length > 0) {
      for (const variant of product.variants) {
        lines.push({ key: lineKey(product.id, variant.id), product, variant, stock: variant.stock });
      }
    } else {
      lines.push({ key: lineKey(product.id), product, stock: product.stock });
    }
  }
  return lines;
}

/**
 * Carrito persistente por tienda (clave `vendelier:cart:<slug>` en localStorage).
 * Sobrevive a recargas, se sincroniza entre pestañas y se reajusta contra el
 * catálogo vigente con `reconcile` (descarta líneas inexistentes y recorta al stock).
 */
export function useCart(slug: string, products: Product[]) {
  const [state, setState] = useState<{ slug: string; quantities: Quantities }>(() => ({
    slug,
    quantities: loadStoredCart(slug),
  }));

  // Si cambia la tienda se carga su propio carrito (derivado durante el render).
  let quantities = state.quantities;
  if (state.slug !== slug) {
    quantities = loadStoredCart(slug);
    setState({ slug, quantities });
  }

  useEffect(() => {
    saveStoredCart(slug, quantities);
  }, [slug, quantities]);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== null && event.key !== cartStorageKey(slug)) return;
      const next = loadStoredCart(slug);
      setState((current) => (current.slug === slug && !sameCart(current.quantities, next) ? { slug, quantities: next } : current));
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [slug]);

  const update = useCallback((change: (current: Quantities) => Quantities) => {
    setState((current) => {
      const next = change(current.quantities);
      return next === current.quantities ? current : { slug: current.slug, quantities: next };
    });
  }, []);

  const adjust = useCallback((key: string, stock: number, change: (quantity: number) => number) => {
    update((current) => {
      const existing = current[key] ?? 0;
      if (existing === 0 && Object.keys(current).length >= maxDistinctProducts) return current;
      const next = Math.max(0, Math.min(change(existing), maxOrderQuantity(stock)));
      if (next === existing) return current;
      if (next > 0) return { ...current, [key]: next };
      return Object.fromEntries(Object.entries(current).filter(([id]) => id !== key));
    });
  }, [update]);

  const clear = useCallback(() => update((current) => (Object.keys(current).length === 0 ? current : {})), [update]);

  const reconcile = useCallback((catalogue: Product[]) => {
    update((current) => {
      const next = Object.fromEntries(
        sellableLines(catalogue).flatMap(({ key, stock }) => {
          const quantity = Math.min(current[key] ?? 0, maxOrderQuantity(stock));
          return quantity > 0 ? [[key, quantity] as const] : [];
        }),
      );
      return sameCart(current, next) ? current : next;
    });
  }, [update]);

  const lines = useMemo<CartLine[]>(
    () => sellableLines(products).flatMap(({ key, product, variant }) => {
      const quantity = quantities[key];
      return quantity ? [{ key, product, variant, quantity }] : [];
    }),
    [products, quantities],
  );

  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  const total = lines.reduce((cents, line) => cents + (line.variant?.priceCents ?? line.product.priceCents) * line.quantity, 0);

  const quantityOf = useCallback((product: Product, variant?: ProductVariant) => quantities[lineKey(product.id, variant?.id)] ?? 0, [quantities]);

  /** Unidades que aún se pueden agregar de esa línea (stock, tope por producto y tope de líneas). */
  const availableToAdd = useCallback((product: Product, variant?: ProductVariant) => {
    const stock = variant ? variant.stock : product.stock;
    const quantity = quantityOf(product, variant);
    if (quantity === 0 && lines.length >= maxDistinctProducts) return 0;
    return Math.max(0, maxOrderQuantity(stock) - quantity);
  }, [lines.length, quantityOf]);

  return { quantities, lines, count, total, adjust, clear, reconcile, availableToAdd };
}
