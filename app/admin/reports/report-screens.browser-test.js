// Render authentic report route entry points against fixture permissions/data and test screen/print CSS.
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS fixture registers tsx first. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { readFileSync, existsSync } = require("node:fs");
const Module = require("node:module");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { chromium } = require("playwright-core");
const { Permission } = require("@prisma/client");

let currentUrl = new URL("https://success-plus.test/admin/reports");
let roles = [Permission.ADMIN_VIEW_REPORT_FLEET_TCO, Permission.ADMIN_VIEW_ITEMS];
let fleetQueries = 0;

function loadFixtureModules() {
  const original = Module._load;
  const mock = {
    "next/navigation": {
      redirect: (href) => { throw new Error("redirect:" + href); },
      usePathname: () => currentUrl.pathname,
      useSearchParams: () => currentUrl.searchParams,
    },
    "next/link": ({ children, ...props }) => {
      delete props.prefetch;
      return createElement("a", props, children);
    },
    "next-auth": { getServerSession: async () => ({ user: { id: "fixture-user" } }) },
    "@/app/lib/auth": { authOptions: {} },
    "@/app/lib/permissions": {
      loadUserPermissions: async () => ({ allowAll: false, permissions: new Set(roles) }),
      hasAnyPermission: (perms, required) => required.some((permission) => perms.permissions.has(permission)),
    },
    "@/app/lib/prisma": {
      prisma: {
        user: { findUnique: async () => ({ uiPreferences: {} }) },
        companyVehicle: {
          findMany: async ({ where }) => {
            assert.deepEqual(where, { active: true });
            fleetQueries += 1;
            return [{ id: "fixture-vehicle", name: "Fixture Service Van", vinNumber: "99999999999999999", assignedUser: null, serviceLogs: [], reminders: [] }];
          },
        },
      },
    },
    "./report-screens.module.css": { scope: "scope" },
  };
  Module._load = function (name, ...args) {
    return Object.hasOwn(mock, name) ? mock[name] : original.call(this, name, ...args);
  };
  try {
    return {
      layout: require("./layout.tsx").default,
      routes: {
        "/admin/reports": require("./page.tsx").default,
        "/admin/reports/fleet-tco": require("./fleet-tco/page.tsx").default,
        "/admin/reports/create": require("./create/page.tsx").default,
      },
    };
  } finally {
    Module._load = original;
  }
}

(async () => {
  const { layout, routes } = loadFixtureModules();
  roles = [Permission.ADMIN_VIEW_ITEMS];
  await assert.rejects(routes["/admin/reports/fleet-tco"]({}), { message: "redirect:/" });
  assert.equal(fleetQueries, 0, "unauthorized role must not query report data");
  roles.push(Permission.ADMIN_VIEW_REPORT_FLEET_TCO);
  const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/usr/bin/chromium", chromium.executablePath()]
    .find((path) => path && existsSync(path));
  assert(executablePath, "Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH");
  const browser = await chromium.launch({ executablePath, headless: true });
  const css = readFileSync("app/globals.css", "utf8") + "\n" +
    readFileSync("app/admin/reports/report-screens.module.css", "utf8").replace(/:global\(([^()]+)\)/g, "$1");
  try {
    for (const [width, theme] of [[390, "light"], [390, "dark"], [1280, "light"], [1280, "dark"]]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      try {
        const tab = await context.newPage();
        tab.setDefaultTimeout(5000);
        await tab.route("**/*", async (request) => {
          const requestedUrl = new URL(request.request().url());
          const routePage = routes[requestedUrl.pathname];
          if (!routePage) return request.fulfill({ status: 404 });
          currentUrl = requestedUrl;
          const children = await routePage({ searchParams: Promise.resolve(Object.fromEntries(currentUrl.searchParams)) });
          return request.fulfill({
            contentType: "text/html",
            body: '<!doctype html><html data-theme="' + theme + '"><meta name="viewport" content="width=device-width"><style>' +
              css + "</style>" + renderToStaticMarkup(layout({ children })) + "</html>",
          });
        });
        const noOverflow = () => tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
        await tab.goto("https://success-plus.test/admin/reports");
        await tab.getByRole("heading", { name: "Reports Hub", exact: true }).waitFor();
        assert(await noOverflow());
        assert(await tab.locator('a[data-report-card][href="/admin/reports/fleet-tco"]').count(), "authorized Fleet destination must remain in the hub");
        await tab.goto("https://success-plus.test/admin/reports/fleet-tco?days=190&page=7");
        const tableRegion = tab.getByRole("region", { name: "Fleet costs table" });
        await tableRegion.getByText("Fixture Service Van").waitFor();
        const sizing = await tableRegion.evaluate((node) => ({
          overflows: node.scrollWidth > node.clientWidth, horizontal: getComputedStyle(node).overflowX,
          colored: getComputedStyle(node.querySelector("th")).backgroundColor,
        }));
        assert.equal(sizing.overflows, width < 850);
        assert.equal(sizing.horizontal, "auto");
        assert.equal(sizing.colored, theme === "light" ? "rgb(16, 41, 67)" : "rgb(33, 55, 79)");
        assert(await noOverflow());

        await tab.locator(".report-export-controls summary").click();
        const pdf = new URL(await tab.getByRole("link", { name: "PDF", exact: true }).getAttribute("href"), currentUrl);
        assert.equal(pdf.pathname, "/api/admin/reports/excel");
        assert.equal(pdf.searchParams.get("report"), "fleet-tco");
        assert.equal(pdf.searchParams.get("days"), "190");
        assert.equal(pdf.searchParams.get("page"), null);
        await tab.emulateMedia({ media: "print" });
        assert.equal(await tab.getByRole("button", { name: "Print" }).count(), 0);
        assert.equal(await tableRegion.evaluate((node) => getComputedStyle(node).overflowX), "visible");
        assert(await tableRegion.getByText("Fixture Service Van").isVisible());

        await tab.emulateMedia({ media: "screen" });
        await tab.goto("https://success-plus.test/admin/reports/create");
        await tab.getByRole("heading", { name: "Create Report", exact: true }).waitFor();
        const columns = await tab.locator("[data-report-builder-grid]").evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(" ").length);
        assert.equal(columns, width < 850 ? 1 : 2);
        assert(await noOverflow());
        console.log("PASS hub, report table, export URL, print CSS and builder at " + width + "px " + theme);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
