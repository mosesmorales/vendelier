import { expect, test } from "@playwright/test";

const storeSlug = process.env.E2E_STORE_SLUG ?? "urban-kicks";

test("tienda → carrito → checkout simulado con pago aprobado", async ({ page }) => {
  await page.goto(`/tiendas/${storeSlug}`);
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  // First product with stock that can be added straight from the catalogue.
  const addButton = page.getByRole("button", { name: /^Agregar .+ al carrito$/ }).first();
  await expect(addButton).toBeEnabled();
  const productName = (await addButton.getAttribute("aria-label"))!.replace(/^Agregar (.+) al carrito$/, "$1");
  await addButton.click();

  const cart = page.getByRole("complementary", { name: "Detalle y carrito" });
  await cart.getByRole("link", { name: "Ver carrito" }).click();
  await expect(cart.getByRole("heading", { name: "Tu carrito" })).toBeVisible();
  await expect(cart.getByRole("button", { name: `Quitar ${productName}` })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Carrito \(1\)/ })).toBeVisible();

  const checkout = cart.getByRole("region", { name: "Finalizar compra de prueba" });
  await checkout.getByLabel("Nombre").fill("Cliente de Prueba E2E");
  await checkout.getByLabel("Correo electrónico").fill("cliente.e2e@example.test");
  await checkout.getByLabel("Dirección de prueba").fill("Calle Ficticia 123, CDMX");
  await checkout.getByLabel("Resultado del pago simulado").selectOption("approved");
  await checkout.getByRole("button", { name: "Simular pago y confirmar pedido" }).click();

  await expect(cart.getByText("El pago de prueba fue aprobado.")).toBeVisible();
  await expect(cart.getByRole("heading", { name: "Pedido confirmado" })).toBeVisible();
  await expect(cart.getByText(/^Pedido VD-[A-Z0-9]+$/)).toBeVisible();
  await expect(cart.getByText(/^Total /)).toBeVisible();
});

test("checkout simulado con pago rechazado no crea pedido", async ({ page }) => {
  await page.goto(`/tiendas/${storeSlug}`);
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  await page.getByRole("button", { name: /^Agregar .+ al carrito$/ }).first().click();
  const cart = page.getByRole("complementary", { name: "Detalle y carrito" });
  await cart.getByRole("link", { name: "Ver carrito" }).click();

  const checkout = cart.getByRole("region", { name: "Finalizar compra de prueba" });
  await checkout.getByLabel("Nombre").fill("Cliente de Prueba E2E");
  await checkout.getByLabel("Correo electrónico").fill("cliente.e2e@example.test");
  await checkout.getByLabel("Dirección de prueba").fill("Calle Ficticia 123, CDMX");
  await checkout.getByLabel("Resultado del pago simulado").selectOption("declined");
  await checkout.getByRole("button", { name: "Simular pago y confirmar pedido" }).click();

  await expect(checkout.locator("#checkout-error")).toBeVisible();
  await expect(cart.getByText("El pago de prueba fue aprobado.")).toHaveCount(0);
});

test("de la tienda a la página del producto con su URL propia", async ({ page }) => {
  await page.goto(`/tiendas/${storeSlug}`);
  const detail = page.getByRole("complementary", { name: "Detalle y carrito" });
  const name = (await detail.getByRole("heading", { level: 2 }).first().textContent())!.trim();
  await detail.getByRole("link", { name: "Ver página del producto" }).click();

  await expect(page).toHaveURL(new RegExp(`/tiendas/${storeSlug}/p/[a-z0-9]+(-[a-z0-9]+)*$`));
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByRole("button", { name: "Agregar al carrito" })).toBeVisible();
  await page.getByRole("link", { name: /Volver a la tienda/ }).click();
  await expect(page).toHaveURL(new RegExp(`/tiendas/${storeSlug}$`));
});
