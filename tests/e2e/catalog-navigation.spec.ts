import { expect, test, type Page } from "@playwright/test";

// Contract-level checks for the product page and paginated collections. The API is mocked
// (fictitious store "e2e-mock") so these flows do not depend on the demo catalogue.
const slug = "e2e-mock";
const tenant = { slug, name: "Tienda E2E", publishedAt: "2026-01-01T00:00:00.000Z" };

function product(index: number, extra: Record<string, unknown> = {}) {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    handle: `producto-${index}`,
    name: `Producto ${index}`,
    description: `Descripción del producto ${index}`,
    sku: `E2E-${index}`,
    priceCents: 10_000 + index * 100,
    stock: 5,
    imageId: null,
    options: [],
    variants: [],
    ...extra,
  };
}

const playera = product(100, {
  handle: "playera-basica",
  name: "Playera básica",
  options: [{ name: "Talla", values: ["CH", "M"] }],
  variants: [
    { id: "00000000-0000-4000-8000-000000000101", title: "CH", sku: "E2E-PB-CH", priceCents: 29_900, stock: 0, options: ["CH"] },
    { id: "00000000-0000-4000-8000-000000000102", title: "M", sku: "E2E-PB-M", priceCents: 31_900, stock: 3, options: ["M"] },
  ],
});

const collectionProducts = Array.from({ length: 30 }, (_, index) => product(index + 1));

async function mockApi(page: Page) {
  await page.route(`**/api/store/${slug}/collections`, (route) =>
    route.fulfill({ json: { tenant, theme: null, collections: [{ handle: "basicos", title: "Básicos", productCount: 30 }, { handle: "vacia", title: "Vacía", productCount: 0 }] } }));
  await page.route(`**/api/store/${slug}/collections/basicos?*`, (route) => {
    const url = new URL(route.request().url());
    const page = Number(url.searchParams.get("page"));
    const pageSize = Number(url.searchParams.get("pageSize"));
    route.fulfill({
      json: {
        tenant,
        theme: null,
        collection: { handle: "basicos", title: "Básicos", description: "Lo esencial de la tienda." },
        products: collectionProducts.slice((page - 1) * pageSize, page * pageSize),
        page,
        pageSize,
        total: collectionProducts.length,
      },
    });
  });
  await page.route(`**/api/store/${slug}/products/*`, (route) => {
    const handle = new URL(route.request().url()).pathname.split("/").pop();
    const found = [playera, ...collectionProducts].find((candidate) => candidate.handle === handle);
    return found
      ? route.fulfill({ json: { tenant, theme: null, product: found } })
      : route.fulfill({ status: 404, json: { message: "Product not found." } });
  });
}

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});

test("página de producto: elige variante y agrega al carrito", async ({ page }) => {
  await page.goto(`/tiendas/${slug}/p/playera-basica`);

  await expect(page.getByRole("heading", { level: 1, name: "Playera básica" })).toBeVisible();
  await expect(page).toHaveTitle(/Playera básica · Tienda E2E/);
  // The first variant with stock is preselected.
  await expect(page.getByLabel("Talla")).toHaveValue("00000000-0000-4000-8000-000000000102");
  await expect(page.getByText("MXN 319.00", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Agregar al carrito" }).click();
  await expect(page.getByText("Agregaste 1 unidad al carrito.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Carrito (1)" })).toBeVisible();
  const stored = await page.evaluate((key) => window.localStorage.getItem(key), `vendelier:cart:${slug}`);
  expect(JSON.parse(stored!)).toEqual({ [`${playera.id}:00000000-0000-4000-8000-000000000102`]: 1 });
  await expect(page.getByRole("link", { name: "Ir al carrito" })).toHaveAttribute("href", `/tiendas/${slug}#carrito`);
});

test("página de producto inexistente muestra 404 amable", async ({ page }) => {
  await page.goto(`/tiendas/${slug}/p/no-existe`);
  await expect(page.getByText("Este producto no existe o la tienda aún no ha publicado su catálogo.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver el catálogo" })).toHaveAttribute("href", `/tiendas/${slug}`);
});

test("colección paginada: navega entre páginas y abre un producto", async ({ page }) => {
  await page.goto(`/tiendas/${slug}/c/basicos`);

  await expect(page.getByRole("heading", { level: 1, name: "Básicos" })).toBeVisible();
  await expect(page.getByText("1–24 de 30 productos")).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Colecciones" });
  await expect(nav.getByRole("link", { name: /Básicos/ })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: /Vacía/ })).toHaveCount(0);

  const pagination = page.getByRole("navigation", { name: "Paginación" });
  await expect(pagination.getByRole("link", { name: "Página 1" })).toHaveAttribute("aria-current", "page");
  await pagination.getByRole("link", { name: /Siguiente/ }).click();
  await expect(page).toHaveURL(new RegExp(`/tiendas/${slug}/c/basicos\\?page=2$`));
  await expect(page.getByText("25–30 de 30 productos")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Producto 30" })).toBeVisible();
  await expect(pagination.getByRole("link", { name: "Página 2" })).toHaveAttribute("aria-current", "page");

  await page.getByRole("link", { name: "Producto 27" }).click();
  await expect(page).toHaveURL(new RegExp(`/tiendas/${slug}/p/producto-27$`));
  await expect(page.getByRole("heading", { level: 1, name: "Producto 27" })).toBeVisible();
});

test("colección: página fuera de rango ofrece volver a la primera", async ({ page }) => {
  await page.goto(`/tiendas/${slug}/c/basicos?page=9`);
  await expect(page.getByText("Esta página no tiene productos.")).toBeVisible();
  await page.getByRole("link", { name: "Ir a la primera página" }).click();
  await expect(page.getByText("1–24 de 30 productos")).toBeVisible();
});
