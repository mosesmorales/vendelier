import { expect, test } from "@playwright/test";
import { loginToStudio } from "./helpers";

test("login en Studio → #tema → publicar tema", async ({ page }) => {
  await loginToStudio(page);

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
