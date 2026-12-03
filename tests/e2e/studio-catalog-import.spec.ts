import { expect, test, type Page } from "@playwright/test";
import { loginToStudio } from "./helpers";

const header = "handle,name,description,sku,price,stock,collections,option1_name,option1_value,option2_name,option2_value,option3_name,option3_value,variant_sku";

async function openImport(page: Page) {
  await loginToStudio(page);
  await page.goto("/studio#catalogo");
  const panel = page.getByRole("region", { name: "Importar catálogo" });
  await expect(panel).toBeVisible();
  return panel;
}

// Dry runs against the real API: they validate without writing to the demo catalogue.
test("importación: la vista previa lista los errores por línea y no permite importar", async ({ page }) => {
  const panel = await openImport(page);
  await panel.getByLabel("Contenido").fill([header, "taza-e2e,Taza E2E,,E2E-TAZA,abc,-1,,,,,,,,"].join("\n"));
  await expect(panel.getByRole("radio", { name: "CSV" })).toBeChecked();
  await panel.getByRole("button", { name: "Revisar archivo" }).click();

  await expect(panel.getByText(/Hay \d+ errores?/)).toBeVisible();
  const errors = panel.getByRole("table", { name: "Errores del archivo" });
  await expect(errors.getByRole("row").nth(1)).toContainText("2");
  await expect(panel.getByRole("button", { name: /^Importar/ })).toBeDisabled();
});

test("importación: un archivo válido muestra qué se creará", async ({ page }) => {
  const panel = await openImport(page);
  const sku = `E2E-${Date.now()}`;
  await panel.getByLabel("Contenido").fill([header, `taza-${sku.toLowerCase()},Taza E2E,Cerámica,${sku},149.50,3,,,,,,,,`].join("\n"));
  await panel.getByRole("button", { name: "Revisar archivo" }).click();

  await expect(panel.getByRole("list", { name: "Resumen de la importación" })).toContainText("1 por crear");
  await expect(panel.getByText(`${sku} · línea 2`)).toBeVisible();
  await expect(panel.getByRole("button", { name: "Importar 1 producto" })).toBeEnabled();
});

// Applying is mocked so the demo catalogue does not grow on every run.
test("importación: confirmar aplica y recarga el catálogo", async ({ page }) => {
  let applied = false;
  await page.route("**/api/studio/catalog/import", async (route) => {
    const body = route.request().postDataJSON() as { format: string; dryRun: boolean };
    expect(body.format).toBe("json");
    applied ||= !body.dryRun;
    await route.fulfill({
      json: {
        dryRun: body.dryRun,
        applied: !body.dryRun,
        summary: { create: 1, update: 1, skip: 0 },
        items: [
          { row: 1, sku: "E2E-NUEVO", name: "Nuevo E2E", action: "create" },
          { row: 2, sku: "E2E-VIEJO", name: "Viejo E2E", action: "update" },
        ],
        collections: [{ handle: "e2e", title: "Colección E2E", action: "create" }],
        errors: [],
      },
    });
  });

  const panel = await openImport(page);
  await panel.getByLabel("Contenido").fill(JSON.stringify({ products: [{ sku: "E2E-NUEVO" }, { sku: "E2E-VIEJO" }] }));
  await expect(panel.getByRole("radio", { name: "JSON" })).toBeChecked();
  await panel.getByRole("button", { name: "Revisar archivo" }).click();
  await expect(panel.getByText("Nuevo E2E")).toBeVisible();
  await expect(panel.getByRole("list", { name: "Colecciones del archivo" })).toContainText("Colección E2E · crear");
  await panel.getByRole("button", { name: "Importar 2 productos" }).click();

  await expect(page.getByText("Catálogo importado: 1 producto nuevo y 1 actualizado.")).toBeVisible();
  expect(applied).toBe(true);
  await expect(panel.getByLabel("Contenido")).toHaveValue("");
});
