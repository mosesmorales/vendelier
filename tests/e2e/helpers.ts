import { expect, type Page } from "@playwright/test";

// Demo seed accounts (packages/database seed), never real credentials.
export const studioEmail = process.env.E2E_STUDIO_EMAIL ?? "owner@bloom.mx";
export const studioPassword = process.env.E2E_STUDIO_PASSWORD ?? "VendelierDemo2026!";

export async function loginToStudio(page: Page) {
  await page.goto("/?mode=login");
  const access = page.locator("#acceso");
  await expect(access.getByRole("heading", { name: "Entra a Studio" })).toBeVisible();
  await access.getByLabel("Correo electrónico").fill(studioEmail);
  await access.getByLabel("Contraseña").fill(studioPassword);
  await access.getByRole("button", { name: "Iniciar sesión en Studio" }).click();
  await page.waitForURL(/\/studio/);
}
