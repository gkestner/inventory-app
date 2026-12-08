// Render the actual Admin route and hydrate its actual search component with fixture data only.
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS fixture registers tsx first. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { build } = require("esbuild");
const Module = require("node:module");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { chromium } = require("playwright-core");
const { Permission: P, Role } = require("@prisma/client");

const admin = { userId: "fixture-admin", role: Role.ADMIN, allowAll: true, isAdmin: true, permissions: new Set() };
const granted = (...permissions) => ({ ...admin, role: Role.EMPLOYEE, allowAll: false, isAdmin: false, permissions: new Set(permissions) });
let access = granted(P.ADMIN_VIEW_ITEMS);
let session = { user: { id: "fixture-user", role: Role.EMPLOYEE } };
let queries = [];
let unavailableAlerts = false;
const prisma = {
  user: { findUnique: async () => ({ uiPreferences: null }) },
  $queryRaw: async () => { queries.push(["report"]); throw Error("dashboard must not run report queries"); },
  inventoryOrder: { count: async ({ where }) => { queries.push(["receipt", where]); return 4; } },
  inventoryAlert: { count: async ({ where }) => {
    queries.push(["alert", where]);
    if (unavailableAlerts) throw Error("fixture count unavailable");
    return 0;
  } },
  workOrder: { count: async ({ where }) => { queries.push(["work", where]); return 2; } },
  maintenanceRequest: { count: async ({ where }) => { queries.push(["request", where]); return 8; } },
  partsCheckoutTicket: { count: async ({ where }) => { queries.push(["checkout", where]); return 1; } },
};
const classNames = "__esModule";
function load() {
  const original = Module._load;
  const mock = {
    "./components/DashboardCards": () => null,
    "./invoices/actions": { reviewInvoicesForWindow: async () => ({ groups: [] }) },
    "next/navigation": { redirect: (href) => { throw Error("redirect:" + href); } },
    "next-auth": { getServerSession: async () => session },
    "next/link": ({ href, children, className, title }) => createElement("a", { href, className, title }, children),
    "@/app/lib/auth": { authOptions: {} },
    "@/app/lib/prisma": { prisma },
    "@/app/lib/permissions": {
      loadUserPermissions: async () => access,
      hasAnyPermission: (perms, required) => perms.allowAll || required.some((p) => perms.permissions.has(p)),
    },
    "./admin-home.module.css": new Proxy({}, { get: (_value, k) => k === classNames ? false : "admin-fixture-" + k }),
    "./components/admin-home.module.css": new Proxy({}, { get: (_value, k) => k === classNames ? false : "admin-fixture-" + k }),
  };
  Module._load = function (name, ...args) {
    return Object.hasOwn(mock, name) ? mock[name] : original.call(this, name, ...args);
  };
  try {
    return {
      page: require("../app/admin/page.tsx").default,
      getTools: require("../app/admin/components/admin-tool-catalog.ts").getAdminTools,
      filterTools: require("../app/admin/components/admin-tool-search.ts").filterAdminTools,
    };
  } finally { Module._load = original; }
}

async function browserBundle() {
  return (await build({
    stdin: { resolveDir: process.cwd(), loader: "jsx", contents: `
      import { createElement } from "react";
      import { createRoot } from "react-dom/client";
      import Directory from "./app/admin/components/AdminToolDirectory";
      const entry = document.querySelector("#all-tools");
      const container = document.createElement("div");
      container.style.display = "contents";
      entry.replaceWith(container);
      createRoot(container).render(createElement(Directory, window.adminToolFixture));
    ` },
    jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, bundle: true, write: false,
    plugins: [{
      name: "safe-test-shims",
      setup(hook) {
        hook.onResolve({ filter: /^next\/link$|admin-home\.module\.css$/ }, ({ path }) => ({ path, namespace: "fixture" }));
        hook.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
          contents: path === "next/link"
            ? 'import { createElement } from "react"; export default function Link({ href, children, className, title }) { return createElement("a", { href, className, title }, children); }'
            : 'export default new Proxy({}, { get: (_obj, key) => "admin-fixture-" + key });',
          resolveDir: process.cwd(),
        }));
      },
    }],
  })).outputFiles[0].text;
}

(async () => {
  const { page, getTools, filterTools } = load();
  session = null;
  await assert.rejects(page({}), { message: "redirect:/login" });
  session = { user: { id: "fixture-user", role: Role.EMPLOYEE } };
  access = granted(P.VIEW_CHECKOUT);
  await assert.rejects(page({}), { message: "redirect:/" });
  session = { user: { id: "fixture-technician", role: Role.MAINTENANCE } };
  access = { ...granted(P.VIEW_WORK_ORDERS, P.VIEW_INVENTORY, P.VIEW_COMPANY_VEHICLE_LOG,
    P.CREATE_COMPANY_VEHICLE_INFO, P.EDIT_COMPANY_VEHICLE_INFO), role: Role.MAINTENANCE };
  await assert.rejects(page({ searchParams: Promise.resolve({ tool: "users" }) }), { message: "redirect:/" });
  assert.deepEqual(queries, [], "unauthorized workspace visits must never query office queues");

  session = { user: { id: "fixture-user", role: Role.EMPLOYEE } };
  access = granted(P.ADMIN_VIEW_USERS);
  const usersHtml = renderToStaticMarkup(await page({}));
  assert.match(usersHtml, /No attention queues are assigned/);
  assert.match(usersHtml, /href="\/admin\/users"/);
  assert.doesNotMatch(usersHtml, /Parts to Order|needs-ordering/);
  assert(!getTools(access).some(({ href }) => href === "/maintenance"));
  assert.doesNotMatch(usersHtml, /href="\/admin\/roles"/);
  assert.deepEqual(queries, []);

  access = granted(P.ADMIN_VIEW_ITEMS);
  unavailableAlerts = true;
  const rendered = renderToStaticMarkup(await page({ searchParams: Promise.resolve({ tool: "received" }) }));
  assert.match(rendered, /Count unavailable/);
  assert.match(rendered, /4 waiting/);
  assert.match(rendered, /Parts to Order/);
  assert.match(rendered, /View report/);
  assert.doesNotMatch(rendered, /Parts to Order<\/strong><span[^>]*data-state/);
  assert.doesNotMatch(rendered, /href="\/admin\/users"/);
  assert.deepEqual(queries, [["receipt", { status: "ARRIVED" }], ["alert", { resolvedAt: null }]]);
  unavailableAlerts = false;

  queries = [];
  access = granted(P.ADMIN_VIEW_USERS, P.ADMIN_EDIT_ITEMS);
  assert.match(renderToStaticMarkup(await page({})), /Parts to Order/);
  assert.deepEqual(queries, [["receipt", { status: "ARRIVED" }], ["alert", { resolvedAt: null }]]);

  queries = [];
  access = granted(P.ADMIN_VIEW_USERS, P.ADMIN_IMPORT_EXPORT_ITEMS);
  assert.doesNotMatch(renderToStaticMarkup(await page({})), /Parts to Order|needs-ordering/);
  assert.deepEqual(queries, []);

  const allTools = getTools(admin);
  assert.equal(new Set(allTools.map(({ href }) => href)).size, allTools.length);
  for (const href of ["/office", "/store", "/maintenance", "/store/compliance", "/admin/accounting", "/admin/reports", "/admin/roles", "/admin/invoices/print-batch"]) {
    assert.ok(allTools.some((tool) => tool.href === href), href + " should remain discoverable");
  }
  assert.ok(!allTools.some((tool) => tool.href === "/maintenance/checkout"), "no new designated station entry");
  assert.equal(filterTools(allTools, "invoice, batch")[0].href, "/admin/invoices/print-batch");

  const browserScript = await browserBundle();
  const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/usr/bin/chromium", chromium.executablePath()]
    .find((path) => path && existsSync(path));
  assert(executablePath, "Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH for browser checks");
  const browser = await chromium.launch({ executablePath, headless: true });
  const css = readFileSync("app/globals.css", "utf8") + "\n" + readFileSync("app/admin/components/admin-home.module.css", "utf8").replace(/:global\(([^()]+)\)/g, "$1").replace(/\.([a-zA-Z_][\w-]*)/g, ".admin-fixture-$1");
  try {
    for (const [width, theme] of [[320, "light"], [320, "dark"], [768, "light"], [768, "dark"], [1280, "light"], [1280, "dark"]]) {
      queries = [];
      access = width === 768 ? granted(P.ADMIN_VIEW_ITEMS) : admin;
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      try {
        const tab = await ctx.newPage();
        await ctx.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          if (url.pathname !== "/admin") return route.fulfill({ status: 404 });
          assert.equal(route.request().method(), "GET");
          const initialQuery = url.searchParams.get("tool") ?? "";
          const ssr = renderToStaticMarkup(await page({ searchParams: Promise.resolve({ tool: initialQuery }) }));
          const props = JSON.stringify({ tools: getTools(access), initialQuery }).replace(/</g, "\\u003c");
          return route.fulfill({
            contentType: "text/html",
            body: '<!doctype html><html data-theme="' + theme + '"><meta name="viewport" content="width=device-width"><style>' + css + '</style>' +
              ssr + '<script>window.adminToolFixture=' + props + '</script><script>' + browserScript + '</script></html>',
          });
        });
        await tab.goto("https://success-plus.test/admin");
        await tab.getByRole("heading", { name: "Admin Dashboard" }).waitFor();
        const actionHeading = tab.getByRole("heading", { name: "Needs Attention" });
        await actionHeading.waitFor();
        assert.equal(await tab.locator("main[data-admin-dashboard-root]").count(), 1);
        assert.equal(await tab.getByRole("link", { name: /Browse All Tools/ }).count(), 0);
        const maintenance = tab.getByRole("navigation", { name: "Workspaces" }).getByRole("link", { name: "Maintenance", exact: false });
        assert.equal(await maintenance.getAttribute("href"), "/maintenance");
        const shortcuts = tab.getByRole("navigation", { name: "Admin quick links" });
        assert.deepEqual(await shortcuts.getByRole("link").allTextContents(),
          access.allowAll ? ["Inventory", "Reports", "Users & Access", "Settings"] : ["Inventory", "Reports", "Settings"]);
        const expectedColumns = 2;
        assert.equal(await shortcuts.locator(".admin-fixture-quickTools").evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(" ").filter((track) => parseFloat(track) > 0).length), expectedColumns);
        for (const link of await shortcuts.getByRole("link").all()) {
          const bounds = await link.boundingBox();
          assert(bounds && bounds.height >= 50 && bounds.y + bounds.height < 702, "quick link should remain a large, near-top tile at " + width + "px: " + JSON.stringify(bounds));
        }

        const contrast = await actionHeading.evaluate((node) => {
          function luminance(color) {
            const rgb = color.match(/[\d.]+/g).slice(0, 3).map(Number).map((component) => {
              const value = component / 255;
              return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
          }
          const a = luminance(getComputedStyle(node).color);
          const b = luminance(getComputedStyle(node.closest(".admin-fixture-attention")).backgroundColor);
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        });
        assert(contrast >= 4.5, "Needs Attention accent should meet text contrast in either theme");

        const primary = tab.getByRole("region", { name: "Needs Attention" });
        assert.deepEqual(await primary.getByRole("link").locator("strong").allTextContents(),
          access.allowAll ? ["Open maintenance requests", "Work orders to review", "Parts to Order"] : ["Parts to Order", "Arrived parts to receive", "Open inventory alerts"]);
        const parts = primary.getByRole("link", { name: /Parts to Order.*View report/ });
        assert.equal(await parts.getAttribute("href"), "/admin/reports/needs-ordering");
        assert.equal(await parts.locator("[data-state]").count(), 0, "no estimated count for the report");
        const disclosure = tab.locator("summary").filter({ hasText: "Other attention queues" });
        if (access.allowAll) {
          assert.equal(await tab.getByRole("link", { name: /Arrived parts to receive/ }).count(), 0);
          assert.match(await disclosure.innerText(), /2 with work waiting/);
          await disclosure.focus();
          await disclosure.press("Enter");
        } else {
          assert.equal(await disclosure.count(), 0);
          await primary.getByRole("link", { name: /Open inventory alerts/ }).waitFor();
        }
        await tab.getByRole("link", { name: /Arrived parts to receive/ }).waitFor();
        const query = tab.getByRole("searchbox", { name: "Find a tool" });
        await query.fill("inventory, receiving");
        await tab.getByRole("link", { name: /^Receiving Queue/ }).waitFor();
        assert.equal(await tab.getByRole("link", { name: /^Inventory Orders/ }).count(), 0);
        await query.fill("not a real tool 1024");
        await tab.getByText(/No matching tools/).waitFor();
        await tab.getByRole("button", { name: "Clear" }).click();
        assert.equal(await query.inputValue(), "");
        await query.fill("inventory, receiving");
        await query.press("Enter");
        assert.match(tab.url(), /tool=inventory%2C\+receiving#all-tools/);
        assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.equal(await tab.locator("#all-tools").evaluate((node) => getComputedStyle(node).backgroundColor),
          theme === "dark" ? "rgb(18, 28, 38)" : "rgb(255, 255, 255)");
        assert.equal(queries.some(([kind]) => kind === "work"), access.allowAll);
        assert.equal(queries.some(([kind]) => kind === "report"), false);
        console.log("PASS Admin attention counts, permitted tools, live search and GET fallback at " + width + "px (" + theme + ")");
      } finally { await ctx.close(); }
    }
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
