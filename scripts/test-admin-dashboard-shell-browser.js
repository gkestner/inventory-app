/* eslint-disable @typescript-eslint/no-require-imports -- Node browser fixture. */
const assert = require("node:assert/strict");
const { readFileSync, existsSync } = require("node:fs");
const { chromium } = require("playwright-core");

const css = readFileSync("app/globals.css", "utf8").replace('@import "tailwindcss";', "");
const root = readFileSync("app/layout.tsx", "utf8");
const layout = readFileSync("app/admin/layout.tsx", "utf8");
assert.match(root, /<details className="app-preview-controls">/);
assert.match(root, /<form action={setDemoModeAction}>/);
assert.equal((root.match(/<form action={setPreviewAction}>/g) || []).length, 3);
assert.match(layout, /className="admin-dashboard-brand"/);
assert.match(layout, /href="\/admin#all-tools"/);
assert.match(layout, /<SignOutButton/);

function fixture(route, theme) {
  const dashboard = route === "/admin";
  return `<!doctype html><html data-theme="${theme}"><meta name="viewport" content="width=device-width,initial-scale=1">
  <style>*{box-sizing:border-box}body{margin:0}${css}</style>
  <body class="app-body">
  <details class="app-preview-controls"><summary class="app-preview-toggle">Admin Options</summary>
    <div class="app-preview-content"><span>Preview Mode</span><button>View as User</button><button>Enable Demo Mode</button></div>
  </details>
  <div class="app-admin-global-nav"><nav aria-label="Global admin navigation"><a href="/admin#all-tools">All Tools</a></nav></div>
  <div id="app-main-content" class="app-content-shell">
  <div class="admin-layout-grid" style="display:grid;grid-template-columns:260px minmax(0,1fr)">
   <aside class="admin-layout-sidebar"><a href="/admin/items">Pinned inventory</a></aside>
   <section class="admin-layout-main" style="background:var(--surface);border:1px solid var(--border);overflow:clip">
    <div class="admin-layout-topbar" style="display:flex;justify-content:space-between;flex-wrap:wrap;padding:12px 16px">
      <div class="admin-workspace-label"><span class="admin-dashboard-brand">Success Plus</span><span class="admin-subpage-brand">Office workspace</span></div>
      <div class="site-nav-actions"><a class="site-link" href="/admin#all-tools">All Tools</a><a class="site-link" href="/settings">Settings</a><button class="site-action">Log out</button></div>
    </div>
    <div class="admin-layout-content">
      ${dashboard ? '<main data-admin-dashboard-root><h1>Admin Dashboard</h1><h2>Needs Attention</h2><section id="all-tools"><h2>Tool Directory</h2></section></main>' : '<main><h1>Inventory Items</h1></main>'}
    </div>
   </section>
  </div></div></body></html>`;
}

(async () => {
  const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/tmp/chromium", chromium.executablePath()].find((file) => file && existsSync(file));
  assert.ok(executablePath);
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    for (const width of [320, 768, 1440]) for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.route("https://fixture.test/**", (route) => route.fulfill({
        contentType: "text/html", body: fixture(new URL(route.request().url()).pathname, theme),
      }));
      await page.goto("https://fixture.test/admin");
      assert.ok(await page.getByText("Success Plus", { exact: true }).isVisible());
      assert.equal(await page.getByRole("navigation", { name: "Global admin navigation" }).count(), 0);
      assert.equal(await page.locator(".admin-layout-sidebar").isVisible(), false);
      assert.equal(await page.getByRole("link", { name: "All Tools", exact: true }).count(), 1);
      assert.ok(await page.getByRole("link", { name: "Settings" }).isVisible());
      assert.ok(await page.getByRole("button", { name: "Log out" }).isVisible());
      assert.equal(await page.getByRole("button", { name: "View as User" }).count(), 0);
      const summary = page.getByText("Admin Options", { exact: true });
      await summary.focus(); await summary.press("Enter");
      assert.ok(await page.getByRole("button", { name: "View as User" }).isVisible());
      assert.ok(await page.getByRole("button", { name: "Enable Demo Mode" }).isVisible());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.getByRole("link", { name: "All Tools", exact: true }).click();
      assert.match(page.url(), /#all-tools$/);
      await page.goto("https://fixture.test/admin/items");
      assert.ok(await page.getByRole("navigation", { name: "Global admin navigation" }).isVisible());
      assert.ok(await page.getByRole("link", { name: "Pinned inventory" }).isVisible());
      assert.ok(await page.getByText("Office workspace", { exact: true }).isVisible());
      console.log(`PASS ${width}px ${theme}: one dashboard bar, preview disclosure, existing subpage navigation`);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
