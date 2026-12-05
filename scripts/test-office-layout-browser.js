// Actual Dashboard/Receiving markup in Chrome with fixture roles and records.
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS fixture registers tsx first. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { readFileSync, existsSync } = require("node:fs");
const Module = require("node:module");
const { createElement: el } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { chromium } = require("playwright-core");
const { Permission } = require("@prisma/client");

const routeName = "/admin/inventory-receiving";
const now = new Date("2026-12-04T11:00:00Z");
let edit = true;
let permReads = 0;
let currentPath = "";
const fixtures = {
  async $queryRaw() { return []; },
  inventoryAlert: { async count() { return 0; } },
  item: { async findMany() { return [{ id: "item-1", sku: "GSK-721", name: "Oven gasket", partNumber: "G-721", active: true, createdAt: now, updatedAt: now, onHandQty: 3, orderedQty: 1, usedQty: 0, minQty: 1, vendor: "SUCCESS_PLUS" }]; } },
  location: { async findMany() { return [{ id: "store-1", name: "Fixture Store" }]; } },
  user: {
    async findMany() { return [{ id: "tech-1", name: "Fixture Tech", role: "EMPLOYEE" }]; },
    async findUnique() { return { uiPreferences: {} }; },
  },
  inventoryOrder: {
    async count() { return currentPath === "/admin/inventory-orders" ? 0 : 1; },
    async findMany() {
      if (currentPath === "/admin/inventory-orders") return [];
      return [{
        id: "receipt-fixture", status: "ARRIVED", quantity: 3, itemId: "item-1", orderedAt: now, arrivedAt: now,
        item: { sku: "GSK-721", name: "Oven gasket", partNumber: "G-721" }, supplierName: "Fixture Supply",
        forUser: { name: "Fixture Technician" }, forStore: { name: "Fixture Store" }, note: "Keep the public test record only.",
      }];
    },
  },
};
const getPerms = () => {
  permReads++;
  return { allowAll: false, permissions: new Set([Permission.ADMIN_VIEW_ITEMS, ...(edit ? [Permission.ADMIN_EDIT_ITEMS] : [])]) };
};
function load() {
  const original = Module._load;
  const mock = {
    "./admin-home.module.css": {},
    "./components/admin-home.module.css": {},
    "next/navigation": { useRouter: () => ({ replace() {} }), redirect: (href) => { throw Error("Unexpected redirect: " + href); } },
    "next-auth": { getServerSession: async () => ({ user: { email: "office@example.test" } }) },
    "next/link": ({ href, children, className, style }) => el("a", { href, className, style }, children),
    "@/app/lib/auth": { authOptions: {} },
    "@/app/lib/prisma": { prisma: fixtures },
    "@/app/lib/permissions": { loadUserPermissions: async () => getPerms(),
      hasAnyPermission: (p, choices) => choices.some((key) => p.permissions.has(key)) },
    "../inventory-orders/actions": { addToInventoryAction: () => { throw Error("never post real stock"); } },
    "@/app/lib/inventory-demand": { getInventoryDemandRecommendations: async () => [] },
    "@/app/lib/app-config": {
      DEFAULT_APP_CONFIG: { orderHistoryPerPage: 25 },
      ORDER_HISTORY_PER_PAGE_OPTIONS: [25, 50],
      loadAppConfig: async () => ({ config: { orderHistoryPerPage: 25 }, isAvailable: true }),
    },
    "./SearchFilters": () => null,
    "./MultiItemOrderLines": () => null,
    "./NewItemAutoCheck": () => null,
    "./OrderTotalPreview": () => null,
    "@/app/settings/SettingsPanel": () => el("label", {}, "Appearance", el("input", { name: "appearance" })),
  };
  Module._load = function (name, ...args) {
    return Object.hasOwn(mock, name) ? mock[name] : original.call(this, name, ...args);
  };
  try {
    return {
      "/admin": require("../app/admin/page.tsx").default,
      [routeName]: require("../app/admin/inventory-receiving/page.tsx").default,
      "/admin/reports/needs-ordering": require("../app/admin/reports/needs-ordering/page.tsx").default,
      "/admin/items": require("../app/admin/items/page.tsx").default,
      "/admin/inventory-orders": require("../app/admin/inventory-orders/page.tsx").default,
      "/settings": require("../app/settings/page.tsx").default,
    };
  } finally {
    Module._load = original;
  }
}

async function main() {
  const pages = load();
  const css = readFileSync("app/globals.css", "utf8");
  const executablePath = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/chromium", "/usr/bin/google-chrome", chromium.executablePath(),
  ].find((candidate) => candidate && existsSync(candidate));
  assert(executablePath, "Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH");
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    for (const [width, theme] of [320, 768, 1280].flatMap((width) => [[width, "light"], [width, "dark"]])) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      try {
        const page = await ctx.newPage();
        let failed;
        await ctx.route("**/*", async (r) => {
          const url = new URL(r.request().url());
          if (!pages[url.pathname]) return r.fulfill({ status: 404 });
          try {
            assert.equal(r.request().method(), "GET");
            currentPath = url.pathname;
            const body = await pages[url.pathname]({ searchParams: Promise.resolve(Object.fromEntries(url.searchParams)) });
            return r.fulfill({
              contentType: "text/html",
              body: '<!DOCTYPE html><html lang="en" data-theme="' + theme + '"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>' + css + 'body{margin:0;font-family:system-ui,sans-serif}</style><div id="app-main-content">' + renderToStaticMarkup(body) + '</div></html>',
            });
          } catch (error) {
            failed = error;
            return r.fulfill({ status: 500, body: String(error) });
          }
        });
        edit = true;
        const noPageOverflow = async () => {
          if (failed) throw failed;
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        };
        await page.goto("https://success-plus.test/admin");
        await noPageOverflow();
        await page.getByRole("heading", { name: "Admin Dashboard" }).waitFor();
        assert.equal(await page.locator('#all-tools a[href="/admin/users"]').count(), 0, "no unauthorized admin card");
        await page.locator('#all-tools a[href="/admin/inventory-receiving"]').click();
        await noPageOverflow();
        await page.getByText(/Oven gasket/, { exact: false }).last().waitFor();
        assert.equal(await page.getByRole("button", { name: "Add to Inventory" }).count(), 1);
        assert((await page.getByRole("button", { name: "Add to Inventory" }).boundingBox()).height >= 48);
        assert(await page.getByText("Fixture Supply", { exact: true }).isVisible());
        const queues = page.getByRole("navigation", { name: "Inventory queue" });
        assert.equal(await queues.locator('[aria-current="page"]').innerText(), "Arrived");
        assert.equal(await queues.getByRole("link", { name: "Alerts" }).getAttribute("href"), "/admin/inventory-alerts");
        const receivingTitle = page.getByRole("heading", { name: "Receiving Queue" });
        assert.equal(await receivingTitle.evaluate((e) => getComputedStyle(e).borderInlineStartWidth), "3px");
        if (width === 1280 && process.env.SCREEN_PREVIEW_DIR) {
          await page.screenshot({ path: process.env.SCREEN_PREVIEW_DIR + "/Success_Plus_Receiving_" + theme + ".png" });
        }
        await page.emulateMedia({ media: "print" });
        assert.equal(await receivingTitle.evaluate((e) => getComputedStyle(e).borderInlineStartWidth), "0px");
        await page.emulateMedia({ media: "screen" });
        edit = false;
        await page.reload();
        await noPageOverflow();
        assert.equal(await page.getByRole("button", { name: "Add to Inventory" }).count(), 0, "view-only has no form to submit");
        await queues.getByRole("link", { name: "Needs Ordering" }).click();
        await noPageOverflow();
        assert.equal(await queues.locator('[aria-current="page"]').innerText(), "Needs Ordering");
        assert.equal(await queues.getByRole("link", { name: "Arrived" }).getAttribute("href"), routeName);
        await page.goto("https://success-plus.test/admin/items");
        await noPageOverflow();
        await page.getByRole("heading", { name: "Items" }).waitFor();
        await page.getByRole("link", { name: "Go to item search" }).click();
        assert((await page.getByRole("searchbox", { name: "Search the item catalog" }).boundingBox()).height >= 48);
        await page.goto("https://success-plus.test/admin/inventory-orders");
        await noPageOverflow();
        await page.getByRole("heading", { name: "Inventory Orders" }).waitFor();
        assert((await page.getByRole("link", { name: "AI Price Lookup" }).boundingBox()).height >= 48);
        await page.goto("https://success-plus.test/settings");
        await noPageOverflow();
        await page.getByRole("heading", { name: "Account Settings" }).waitFor();
        assert((await page.getByRole("link", { name: "Back to home" }).boundingBox()).height >= 48);
        console.log("PASS office dashboard, receiving, items, order history and settings at " + width + "px (" + theme + ")");
      } finally {
        await ctx.close();
      }
    }
    assert(permReads >= 3);
  } finally {
    await browser.close();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
