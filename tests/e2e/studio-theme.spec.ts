import { expect, test } from "@playwright/test";

// Demo seed accounts (packages/database seed), never real credentials.
const email = process.env.E2E_STUDIO_EMAIL ?? "owner@bloom.mx";
const password = process.env.E2E_STUDIO_PASSWORD ?? "VendelierDemo2026!";

test("login en Studio → #tema → publicar tema", async ({ page }) => {
  await page.goto("/?mode=login");
  const access = page.locator("#acceso");
  await expect(access.getByRole("heading", { name: "Entra a Studio" })).toBeVisible();
  await access.getByLabel("Correo electrónico").fill(email);
  await access.getByLabel("Contraseña").fill(password);
  await access.getByRole("button", { name: "Iniciar sesión en Studio" }).click();
  await page.waitForURL(/\/studio/);

  await page.goto("/studio#tema");
  const editor = page.getByRole("region", { name: "Editor de tema y secciones" });
  await expect(editor).toBeVisible();

  const publish = editor.getByRole("button", { name: "Publicar tema" });
  await expect(publish).toBeEnabled();
  await publish.click();

  const confirm = editor.getByRole("group", { name: "Confirmar publicación del tema" });
  await expect(confirm).toContainText(/Publicar el borrador como versión \d+/);
  await confirm.getByRole("button", { name: "Confirmar publicación" }).click();

  await expect(editor.getByText("Tema publicado. Tu tienda ya muestra esta versión.")).toBeVisible();
});
