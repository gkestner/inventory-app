/* eslint-disable @typescript-eslint/no-require-imports -- synthetic fixture for the actual server route. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { readFileSync, existsSync } = require("node:fs");
const Module = require("node:module");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { Permission, InventoryAlertType } = require("@prisma/client");
const { chromium } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const pageFile = "app/admin/inventory-alerts/page.tsx";
const sourceAt = (revision) => execFileSync("git", ["show", revision + ":" + pageFile], {
  encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
});
let baseline;
try {
  baseline = sourceAt("8aad59d5629034c2b623a76b5a6608ef383b462f"); // published v0.1.33
} catch {
  baseline = sourceAt("435fd17a1a815ba5e39cc77b2b5b833e4eccb8e0"); // exact local staging tree
}
const modified = readFileSync("app/admin/inventory-alerts/page.tsx", "utf8");
const critical = (text) => text.slice(text.indexOf("  async function resolveAlertAction"), text.indexOf(text.includes("  const backlogCutoff") ? "  const backlogCutoff" : "  const where: Prisma.InventoryAlertWhereInput"));
assert.equal(critical(modified), critical(baseline), "existing individual and selected-resolution actions must not change");
const alert = {
  id: "sample-alert", type: InventoryAlertType.TECH_REQUEST_ORDER, createdAt: new Date("2026-12-04T21:04:45Z"),
  storeName: "Sample Store Northeast", checkoutId: "checkout-sample-1234", createdByName: "Sample Technician",
  item: { sku: "010200-0494", name: "Spray Guide Assembly", partNumber: "208586-01" },
  note: "Technician requested a reorder.", qtyDelta: -2, onHandAfter: 10, orderedAfter: 0,
  availableAfter: 10, minQtyAtTime: 0, resolvedAt: null, resolvedByName: null,
};
let level = "edit";
let sessions = 0;
let countReads = 0;
const mocks = {
  "next/navigation": { redirect: (href) => { throw Error("redirect:" + href); } },
  "next-auth": { getServerSession: async () => { sessions++; return level === "signed-out" ? null : { user: { id: "fixture" } }; } },
  "next/link": ({ children, prefetch: _prefetch, ...props }) => createElement("a",props,children),
  "@/app/lib/auth": { authOptions: {} },
  "@/app/lib/prisma": { prisma: { inventoryAlert: { count: async () => 2, groupBy: async () => {
    countReads++;
    return [{ type: InventoryAlertType.NEGATIVE_ON_HAND, _count: { _all: 451 } }, { type: InventoryAlertType.TECH_REQUEST_ORDER, _count: { _all: 15 } }];
  }, findMany: async () => [alert, {
    ...alert, id: "sample-resolved", type: InventoryAlertType.NEGATIVE_ON_HAND, resolvedAt: new Date("2026-12-05T00:00:00Z"), item: { ...alert.item, sku: "030100-1A", name: "Door Gasket" },
  }] } } },
  "@/app/lib/permissions": {
    loadUserPermissions: async () => ({
      allowAll: level === "admin",
      permissions: new Set(level === "edit" ? [Permission.ADMIN_EDIT_ITEMS] : level === "view" ? [Permission.ADMIN_VIEW_ITEMS] : []),
    }),
    hasAnyPermission: (p, required) => required.some((k) => p.permissions.has(k)),
  },
  "@/app/components/LiveInventorySearchField": ({ name, defaultValue, ...props }) => createElement("input", { name, defaultValue, ...props }),
};
const original = Module._load;
Module._load = function(name, ...args) { return Object.hasOwn(mocks, name) ? mocks[name] : original.call(this, name, ...args); };
let route;
try { route = require("../app/admin/inventory-alerts/page.tsx").default; } finally { Module._load = original; }

(async () => {
  const render = async () => renderToStaticMarkup(await route({ searchParams: Promise.resolve({ status: "all" }) }));
  level = "signed-out";
  await assert.rejects(render, { message: "redirect:/login" });
  level = "none";
  await assert.rejects(render, { message: "redirect:/" });
  const css = readFileSync("app/globals.css", "utf8").replace('@import "tailwindcss";', "");
  const bin = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/tmp/chromium", chromium.executablePath()].find((p) => p && existsSync(p));
  assert(bin);
  const browser = await chromium.launch({ executablePath: bin, headless: true });
  try {
    for (const theme of ["light", "dark"]) for (const [width, frame] of [[320,320],[570,570],[1280,930],[1440,1440]]) {
      const tab = await browser.newPage({ viewport: { width, height: 960 } });
      await tab.route("https://alerts.test/**", async (request) => {
        assert.equal(request.request().method(), "GET");
        const view = await render();
        await request.fulfill({ contentType: "text/html; charset=utf-8", body: '<!doctype html><html lang="en" data-theme="' + theme
          + '"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>' + css
          + 'body{margin:0;font-family:system-ui,sans-serif}*{box-sizing:border-box}</style><div id="app-main-content" style="max-width:'+frame+'px;margin-inline:auto">' + view + '</div></html>' });
      });
      level = "edit";
      await tab.goto("https://alerts.test/alerts");
      const queues = tab.getByRole("navigation", { name: "Inventory queue" });
      assert.equal(await queues.locator('[aria-current="page"]').innerText(), "Alerts");
      assert.equal(await queues.getByRole("link", { name: "Arrived" }).getAttribute("href"), "/admin/inventory-receiving");
      const row = tab.getByRole("row").filter({ hasText: "Spray Guide Assembly" });
      assert.equal(await row.evaluate((e) => getComputedStyle(e).display), frame < 1030 ? "grid" : "table-row");
      assert.equal(await tab.getByRole("checkbox").count(), 1, "resolved rows cannot be selected");
      const selection = tab.getByRole("checkbox");
      await selection.check();
      assert.deepEqual(await tab.locator("#bulkResolveAlertsForm").evaluate((form) => new FormData(form).getAll("alertIds")), [alert.id]);
      const note = row.getByRole("textbox", { name: /note/i });
      assert.equal(await note.evaluate((e) => e.required), true);
      assert((await note.boundingBox()).width >= 135);
      assert((await row.getByRole("button",{name:"Resolve",exact:true}).boundingBox()).height >= 44);
      assert(await row.getByText("Technician reorder request").isVisible());
      assert(await row.getByText("Available", { exact: true }).isVisible());
      assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.SCREEN_PREVIEW_DIR && width === 570 && theme === "dark") {
        await tab.screenshot({path: process.env.SCREEN_PREVIEW_DIR + "/Success_Plus_Inventory_Alerts_Mobile.png"});
      }
      const backlog = tab.getByText("Resolve alert backlog across all pages", { exact: true });
      assert(await backlog.isVisible());
      await backlog.click();
      await tab.getByText(/451 open stock alerts and 15 open technician reorder requests/).waitFor();
      assert.equal(await tab.getByRole("checkbox", { name: /include technician/i }).isChecked(), false);
      assert.equal(await tab.getByRole("checkbox", { name: /reviewed the filters/i }).evaluate((el) => el.required), true);
      assert((await tab.getByRole("button", { name: "Resolve matching backlog" }).boundingBox()).height >= 44);
      const beforeView = countReads;
      level = "view";
      await tab.reload();
      assert.equal(countReads, beforeView);
      assert.equal(await backlog.count(),0);
      assert.equal(await tab.getByRole("checkbox").count(), 0);
      assert.equal(await tab.getByRole("button", { name: /resolve/i }).count(), 0);
      assert(await tab.getByText("Spray Guide Assembly", { exact: false }).isVisible());
      level = "admin";
      await tab.reload();
      assert.equal(await tab.getByRole("button", { name: /resolve/i }).count(), 2);
      console.log(`PASS ${theme}, ${width}px window / ${frame}px workspace: readable alerts, selection, required note, editor and view-only access`);
      await tab.close();
    }
    assert(sessions >= 26);
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
