/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS loader for fixture-rendering server components. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const Module = require("node:module");
const { createElement: el } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { Permission, Role } = require("@prisma/client");
const { chromium } = require("playwright-core");

let signedIn = true;
let perms;
const actor = { id: "fixture-user", email: "fixture@example.test" };
const store = { id: "fixture-store", name: "Test Store", active: true, receiptEnabled: true };
const mock = {
  "next/navigation": { redirect(href) {
    throw Object.assign(new Error(href), { digest: "NEXT_REDIRECT;" + href });
  } },
  "next-auth": { getServerSession: async () => signedIn ? { user: actor } : null },
  "next/link": ({ children, prefetch: _prefetch, ...props }) => el("a", props, children),
  "@/app/lib/auth": { authOptions: {} },
  "@/app/lib/prisma": { prisma: {
    item: { findMany: async () => [] },
    location: { findMany: async () => [store] },
    user: { findMany: async () => [], findUnique: async () => ({ ...actor, active: true, location: store, allowedLocations: [] }) },
    partsCheckoutTicket: { findMany: async () => [] },
  } },
  "@/app/lib/permissions": {
    loadUserPermissions: async () => perms,
    hasAnyPermission: (p, keys) => p.allowAll || keys.some((key) => p.permissions.has(key)),
  },
  "@/app/admin/inventory-orders/ItemPicker": ({ name }) => el("input", { name, "aria-label": "Fixture picker" }),
  "./role-home.module.css": Object.fromEntries(["workspace","hero","eyebrow","sectionTitle","grid","tile","icon","tileBody","arrow","back"].map((key) => [key,key])),
};
const original = Module._load;
Module._load = function (name, ...args) {
  return Object.hasOwn(mock, name) ? mock[name] : original.call(this, name, ...args);
};
let office, storePage, compliance, station, getOfficeActions;
try {
  office = require("../app/office/page.tsx").default;
  storePage = require("../app/store/page.tsx").default;
  compliance = require("../app/store/compliance/page.tsx").default;
  station = require("../app/maintenance/checkout/page.tsx").default;
  ({ getOfficeActions } = require("../app/lib/role-workspaces.ts"));
} finally {
  Module._load = original;
}

const withPermissions = (...keys) => ({ role: Role.EMPLOYEE, allowAll: false, permissions: new Set(keys) });
const html = async (page) => renderToStaticMarkup(await page({ searchParams: Promise.resolve({}) }));
const checkRedirect = (page, url) => assert.rejects(() => html(page), { digest: "NEXT_REDIRECT;" + url });

async function main() {
  signedIn = false;
  for (const page of [office, storePage, compliance, station]) await checkRedirect(page, "/login");
  signedIn = true;
  perms = withPermissions();
  await checkRedirect(office, "/dashboard");
  await checkRedirect(storePage, "/dashboard");
  await checkRedirect(compliance, "/store");
  await checkRedirect(station, "/maintenance");
  assert.deepEqual(getOfficeActions(withPermissions(Permission.ADMIN_EDIT_ITEMS)), [], "edit alone cannot enter existing admin layout");

  perms = withPermissions(Permission.ADMIN_VIEW_ITEMS, Permission.ADMIN_VIEW_SUPPLIERS);
  const officeMarkup = await html(office);
  perms = withPermissions(Permission.VIEW_MAINTENANCE_REQUESTS, Permission.VIEW_PREVENTATIVE_MAINTENANCE);
  const storeMarkup = await html(storePage);
  const complianceMarkup = await html(compliance);
  perms = withPermissions(Permission.VIEW_CHECKOUT);
  const readOnlyMarkup = await html(station);
  perms = withPermissions(Permission.CREATE_CHECKOUT);
  const partsMarkup = await html(station);

  const binary = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/usr/bin/chromium", chromium.executablePath()].find((p) => p && existsSync(p));
  assert(binary, "Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH");
  const browser = await chromium.launch({ executablePath: binary, headless: true });
  const css = ["app/globals.css", "app/components/role-home.module.css"].map((p) => readFileSync(p, "utf8")).join("\n");
  function wrapped(markup, theme) {
    return '<!doctype html><html lang="en" data-theme="' + theme + '"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style></head><body>' + markup + '</body></html>';
  }

  try {
    for (const [width, theme] of [[320,"light"],[768,"dark"],[1280,"light"]]) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
      const page = await ctx.newPage();
      const serve = new Map([["/office",officeMarkup],["/store",storeMarkup],["/store/compliance",complianceMarkup],["/parts-read-only",readOnlyMarkup],["/maintenance/checkout",partsMarkup]]);
      await ctx.route("**/*", async (route) => {
        const { pathname } = new URL(route.request().url());
        const markup = serve.get(pathname);
        await route.fulfill({ status: markup ? 200 : 404, contentType: "text/html", body: wrapped(markup ?? "", theme) });
      });

      const open = async (route) => {
        await page.goto("https://fixture.test" + route);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), [route,width].join(":"));
      };

      await open("/office");
      assert.equal(await page.getByRole("link", { name: /Needs Ordering/ }).getAttribute("href"), "/admin/reports/needs-ordering");
      assert.equal(await page.getByRole("link", { name: /Receive Inventory/ }).getAttribute("href"), "/admin/inventory-receiving");
      assert(await page.getByText("View arrivals and their receiving status.").isVisible());
      assert.equal(await page.getByRole("link", { name: /Order History/ }).getAttribute("href"), "/admin/inventory-orders");
      assert.equal(await page.getByRole("link", { name: /Suppliers/ }).getAttribute("href"), "/admin/suppliers");

      await open("/store");
      assert.equal(await page.getByRole("link", { name: /Request Maintenance/ }).getAttribute("href"), "/maintenance-requests#request-maintenance");
      assert.equal(await page.getByRole("link", { name: /My Requests/ }).getAttribute("href"), "/maintenance-requests#maintenance-request-log");
      await page.getByRole("link", { name: /Store Compliance/ }).click();
      await page.waitForURL("**/store/compliance");
      assert.equal(await page.getByRole("link", { name: /Assigned PM Checklists/ }).getAttribute("href"), "/maintenance/preventative-maintenance");
      assert.equal(await page.getByRole("link", { name: /Temperature/ }).count(), 0);

      await open("/parts-read-only");
      assert.equal(await page.locator('form[action^="/api/maintenance/checkout"]').count(), 0);
      await open("/maintenance/checkout");
      assert.equal(await page.locator("#parts-checkout-form").getAttribute("action"), "/api/maintenance/checkout");
      assert.equal(await page.getByRole("link", { name: /Find a part/ }).getAttribute("href"), "/maintenance/inventory");
      assert(!(await page.locator("#parts-return-form").isVisible()));
      await page.getByRole("link", { name: /Return a part/ }).click();
      await page.locator("#parts-return-form").waitFor({ state: "visible", timeout: 3000 });
      assert.equal(await page.locator("#parts-return-form").getAttribute("action"), "/api/maintenance/checkout/return");
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  console.log("Role workspace and Parts Station fixtures passed at 320, 768, 1280px with no live requests or form submissions.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
