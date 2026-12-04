// Render the real maintenance pages with isolated session and inventory fixtures.
/* eslint-disable @typescript-eslint/no-require-imports -- This CommonJS harness registers tsx first. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const Module = require("node:module");
const { renderToStaticMarkup } = require("react-dom/server");
const { chromium } = require("playwright-core");
const { Permission } = require("@prisma/client");
const { canOpenOfficeInventory, canViewMaintenanceInventory, maintenanceInventoryQuery } = require("../app/lib/maintenance-inventory.ts");

const stockPath = "/maintenance/inventory";
let permissions = new Set([Permission.VIEW_CHECKOUT]);
let session = { user: { email: "technician@example.test" } };
let active = true;
let quantity = 4;
let itemReads = 0;

function Redirect(path) {
  return Object.assign(new Error(path), { redirectPath: path });
}

function withMocks() {
  const db = {
    user: { async findUnique() { return { active }; } },
    item: {
      async findMany(args) {
        itemReads++;
        assert.deepEqual(Object.keys(args.select).sort(), ["id", "labelNumber", "name", "onHandQty", "partNumber", "sku"]);
        assert.equal(args.where.active, true);
        const name = "Oven igniter";
        const sku = "IGN-7";
        const partNumber = "P-14";
        const category = "Ovens";
        const labelNumber = 7;
        const item = { id: "fixture", name, sku, partNumber, labelNumber, onHandQty: quantity };
        assert.deepEqual(args.orderBy, [{ name: "asc" }, { sku: "asc" }]);
        assert.equal(args.take, 25);
        assert.equal(args.skip % 24, 0);
        if (args.skip || args.where.id || args.where.AND?.some((clause) => clause.id?.in?.length === 0)) return [];
        const clauses = args.where.AND || [];
        const fields = { name, sku, partNumber, category, labelNumber };
        return clauses.every((term) => term.OR.some((test) =>
          Object.entries(test).some(([key, match]) =>
            typeof match === "number" ? match === fields[key] : fields[key].toLowerCase().includes(match.contains.toLowerCase())
          )
        )) ? [item] : [];
      }
    }
  };
  const mocks = {
    "next-auth": { getServerSession: async () => session },
    "next/navigation": { redirect(path) { throw Redirect(path); }, usePathname: () => stockPath, useRouter: () => ({ replace() {} }) },
    "next/link": ({ href, children, className, style }) => require("react").createElement("a", { href, className, style }, children),
    "next/script": () => null,
    "@/app/lib/auth": { authOptions: {} },
    "@/app/lib/prisma": { prisma: db },
    "@/app/lib/permissions": {
      loadUserPermissions: async () => ({ allowAll: false, permissions }),
      hasAnyPermission: (perms, choices) => choices.some((item) => perms.permissions.has(item)),
    },
    "@/app/lib/inventory-demand": { getInventoryDemandRecommendations() { throw new Error("Finance query should not run"); } },
  };
  const original = Module._load;
  Module._load = function (name, ...args) {
    return Object.hasOwn(mocks, name) ? mocks[name] : original.call(this, name, ...args);
  };
  try {
    return {
      stock: require("../app/maintenance/inventory/page.tsx").default,
      home: require("../app/maintenance/page.tsx").default,
      layout: require("../app/maintenance/layout.tsx").default,
      legacy: require("../app/inventory/page.tsx").default,
    };
  } finally {
    Module._load = original;
  }
}

async function main() {
  const { stock, home, layout, legacy } = withMocks();
  function perms(...options) { return { allowAll: false, permissions: new Set(options) }; }
  assert(canViewMaintenanceInventory(perms(Permission.VIEW_INVENTORY)));
  assert(canViewMaintenanceInventory(perms(Permission.CREATE_CHECKOUT)));
  assert(!canViewMaintenanceInventory(perms(Permission.VIEW_WORK_ORDERS)));
  assert(!canOpenOfficeInventory(perms(Permission.VIEW_INVENTORY)));
  assert(canOpenOfficeInventory(perms(Permission.ADMIN_EDIT_ITEMS)));
  assert.equal(maintenanceInventoryQuery({ page: "999999999" }).page, 10_000);
  assert.equal(maintenanceInventoryQuery({ page: "-5" }).page, 1);
  await assert.rejects(legacy({ searchParams: Promise.resolve({ q: "P-14" }) }), { redirectPath: stockPath + "?q=P-14" });

  permissions = new Set([Permission.VIEW_WORK_ORDERS]);
  await assert.rejects(stock({ searchParams: Promise.resolve({}) }), { redirectPath: "/maintenance" });
  assert(!renderToStaticMarkup(await home()).includes(stockPath));
  active = false;
  permissions = new Set([Permission.VIEW_INVENTORY]);
  await assert.rejects(stock({ searchParams: Promise.resolve({}) }), { redirectPath: "/login" });
  active = true;
  const signedIn = session;
  session = null;
  await assert.rejects(stock({ searchParams: Promise.resolve({}) }), { redirectPath: "/login" });
  assert.equal(itemReads, 0);
  session = signedIn;
  permissions = new Set([Permission.VIEW_CHECKOUT]);
  const executablePath = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/chromium", "/usr/bin/google-chrome", chromium.executablePath(),
  ].find((candidate) => candidate && existsSync(candidate));
  if (!executablePath) throw new Error("Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH");

  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    for (const width of [390, 768, 1200]) {
      const context = await browser.newContext({ viewport: { width, height: 850 } });
      try {
        const page = await context.newPage();
        let htmlFailure;
        await context.route("**/*", async (route) => {
          try {
            const request = route.request();
            assert.equal(request.method(), "GET");
            const url = new URL(request.url());
            if (url.pathname === "/favicon.ico") return route.fulfill({ status: 404 });
            assert(["/maintenance", stockPath].includes(url.pathname));
            const body = url.pathname === stockPath
              ? await stock({ searchParams: Promise.resolve(Object.fromEntries(url.searchParams)) })
              : await home();
            const markup = renderToStaticMarkup(await layout({ children: body }));
            return route.fulfill({
              contentType: "text/html",
              headers: { "Cache-Control": "no-store" },
              body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font-family:sans-serif}a{color:inherit}</style>' + markup,
            });
          } catch (error) {
            htmlFailure = error;
            return route.fulfill({ status: 500, body: String(error) });
          }
        });
        quantity = 4;
        await page.goto("https://inventory.test/maintenance");
        await page.getByRole("link", { name: "View Current Inventory" }).click();
        await page.getByRole("heading", { name: "Current Inventory" }).waitFor();
        assert.match(await page.getByRole("main").innerText(), /Read only[\s\S]*4 on hand/);
        assert.equal(await page.locator('form:not([method="get"]), textarea, [contenteditable]').count(), 0);
        const search = page.getByRole("searchbox");
        await search.fill("P-14");
        await page.getByRole("button", { name: "Find parts" }).click();
        await page.getByRole("heading", { name: "Oven igniter" }).waitFor();
        assert.match(page.url(), /\?q=P-14/);
        quantity = 0;
        await page.getByRole("link", { name: "Refresh stock" }).click();
        assert.match(await page.getByRole("main").innerText(), /0 on hand \(out of stock\)/);
        await page.getByRole("searchbox").fill("No matching part");
        await page.getByRole("button", { name: "Find parts" }).click();
        await page.getByText("No parts found.", { exact: false }).waitFor();
        await page.getByRole("link", { name: "Clear search" }).click();
        await page.getByRole("heading", { name: "Oven igniter" }).waitFor();
        assert((await page.getByRole("button", { name: "Find parts" }).boundingBox()).height >= 48);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        if (htmlFailure) throw htmlFailure;
        console.log("PASS maintenance hub, search, current stock refresh and read-only controls at " + width + "px");
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
