import { chromium, type FullConfig } from "@playwright/test";

/**
 * Right after `pnpm dev` starts, Turbopack keeps restarting chunks while the API and packages
 * finish their first build, and every open page reloads in a loop. Wait until a page stays put
 * (no main-frame navigation for 3 s) before running the flows. Against `next start` this is instant.
 */
export default async function warmUp(config: FullConfig) {
  const { baseURL, channel } = config.projects[0].use;
  const browser = await chromium.launch({ channel });
  try {
    const page = await browser.newPage({ baseURL });
    let lastNavigation = Date.now();
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) lastNavigation = Date.now();
    });
    const deadline = Date.now() + 120_000;
    for (const path of ["/", "/tiendas/e2e-warm-up", "/tiendas/e2e-warm-up/p/x", "/tiendas/e2e-warm-up/c/x"]) {
      await page.goto(path, { timeout: 120_000 });
      lastNavigation = Date.now();
      while (Date.now() - lastNavigation < 3_000) {
        if (Date.now() > deadline) throw new Error("The dev server kept reloading pages for 2 minutes.");
        await page.waitForTimeout(250);
      }
    }
  } finally {
    await browser.close();
  }
}
