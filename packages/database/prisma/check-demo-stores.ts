/*
 * Valida los paquetes demo-stores/<slug>/store.json sin tocar la base de datos e informa
 * qué fotos reales se encontraron en VENDELIER_DEMO_ASSETS y cuáles faltan o no tienen crédito.
 *
 *   pnpm --filter @vendelier/database demo-stores:check [-- <slug>...]
 */
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import { demoAssetsRoot, findPhoto, listStoreSlugs, loadStorePackage, StorePackageError, storeAssets } from "./demo-stores.js";

try {
  loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url)));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const requested = process.argv.slice(2).filter((arg) => arg !== "--");
const slugs = requested.length > 0 ? requested : listStoreSlugs();
const root = demoAssetsRoot();
console.log(`Fotos: ${root ?? "sin carpeta (define VENDELIER_DEMO_ASSETS); se usarán ilustraciones sintéticas"}`);

let failed = false;
for (const slug of slugs) {
  try {
    const { data } = loadStorePackage(slug);
    const assets = storeAssets(slug);
    const photos = [
      { label: "logo", match: findPhoto(assets, data.assets.logo, "logo") },
      { label: "banner", match: findPhoto(assets, data.assets.banner, "banner") },
      ...data.products.map((product) => ({ label: product.handle, match: findPhoto(assets, product.image, product.handle) })),
      ...data.collections.map((collection) => ({ label: `colección ${collection.handle}`, match: findPhoto(assets, collection.image, `collection-${collection.handle}`) })),
    ];
    const found = photos.filter(({ match }) => match.kind === "photo").length;
    console.log(`✓ ${slug}: ${data.products.length} productos, ${data.collections.length} colecciones, ${data.orders.length} pedidos; fotos reales ${found}/${photos.length}`);
    for (const warning of assets.warnings) console.log(`  ! ${warning}`);
    for (const { label, match } of photos) {
      if (match.kind === "missing" && match.reason) console.log(`  ! ${label}: ${match.reason}`);
    }
  } catch (error) {
    failed = true;
    console.error(error instanceof StorePackageError ? `✗ ${error.message}` : `✗ ${slug}: ${(error as Error).message}`);
  }
}
process.exitCode = failed ? 1 : 0;
