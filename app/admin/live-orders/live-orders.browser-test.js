// Run from the app root. Real route markup and real controls bundled against isolated fixtures.
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS registers tsx first. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const Module = require("node:module");
const { createElement: el } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { build } = require("esbuild");
const { chromium } = require("playwright-core");
const { Permission, Role } = require("@prisma/client");

const fixedDate = new Date("2026-12-04T09:22:00Z");
const sample = Array.from({ length: 34 }, (_, i) => ({
  id: "synthetic-order-" + i,
  status: ["ORDERED", "ARRIVED", "ADDED_TO_INVENTORY", "CANCELLED"][i % 4],
  hiddenFromUserLiveBoard: i === 0,
  orderedAt: fixedDate,
  addedToInventoryAt: fixedDate,
  cancelledAt: fixedDate,
  cancelReason: "Vendor could not fulfill this part.",
  quantity: i + 1,
  unitPrice: 25.1, shippingCost: 4.75, taxCost: 2.35,
  item: {
    name: `Long synthetic equipment order with handle and cover hardware ${i + 1}`,
    sku: "613051",
    partNumber: "LONG-PART-123456789012345678901234",
  },
  forStore: { name: "Fixture Store South Main", locationNumber: 27 },
  forUser: { name: "Fixture Technician" },
  createdByUser: { name: "Fixture Creator" },
}));

let editing = true;
let admin = true;
let queries = [];
const fixtureReadOnly = {
  inventoryOrder: {
    findMany: async (args) => {
      queries.push(args);
      return args.where.hiddenFromUserLiveBoard === false ? sample.filter((row) => !row.hiddenFromUserLiveBoard) : sample;
    },
  },
  user: { findMany: async () => [{ id: "fixture-user", name: "Fixture Viewer", uiPreferences: { notifications: { liveOrderOrderIds: [sample[1].id] } } }] },
};
function load() {
  const original = Module._load;
  const mock = {
    "next/link": ({ children, ...props }) => {
      delete props.prefetch;
      return el("a", props, children);
    },
    "next/navigation": { redirect: (href) => { throw Error("redirect:" + href); } },
    "next-auth": { getServerSession: async () => ({ user: { id: "fixture-user", email: "fixture@example.test", role: Role.EMPLOYEE } }) },
    "@/app/lib/auth": { authOptions: {} },
    "@/app/lib/prisma": { prisma: fixtureReadOnly },
    "@/app/lib/app-config": { loadAppConfig: async () => ({ config: { liveOrdersAddedRetentionDays: 5 } }) },
    "@/app/lib/permissions": {
      loadUserPermissions: async () => ({
        allowAll: false, permissions: new Set(admin
          ? [Permission.ADMIN_VIEW_ITEMS, ...(editing ? [Permission.ADMIN_EDIT_ITEMS] : [])]
          : [Permission.VIEW_LIVE_ORDERS]),
      }),
      hasAnyPermission: (p, keys) => keys.some((key) => p.permissions.has(key)),
    },
    "@/app/components/LiveOrdersBoardControls": () => el("div", { id: "controls-mount" }),
    "./live-orders-board.module.css": new Proxy({}, { get: (_, key) => key === "__esModule" ? false : key }),
  };
  Module._load = function (name, ...args) { return Object.hasOwn(mock, name) ? mock[name] : original.call(this, name, ...args); };
  try {
    return {
      "/admin/live-orders": require("./page.tsx").default,
      "/employee/live-orders": require("../../employee/live-orders/page.tsx").default,
    };
  } finally { Module._load = original; }
}
async function bundle() {
  return (await build({
    stdin: { resolveDir: process.cwd(), loader: "jsx", contents: `
      import { createElement } from "react";
      import { createRoot } from "react-dom/client";
      import Controls from "./app/components/LiveOrdersBoardControls";
      createRoot(document.querySelector("#controls-mount")).render(createElement(Controls));
    ` },
    bundle: true, write: false, jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{
      name: "fixture-next-router",
      setup(plugin) {
        plugin.onResolve({ filter: /^next\/navigation$/ }, ({ path }) => ({ path, namespace: "fixture" }));
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: 'const router = { refresh: () => { window.refreshCount = (window.refreshCount || 0) + 1; } }; export function useRouter() { return router; }',
        }));
      },
    }],
  })).outputFiles[0].text;
}

(async () => {
  const routes = load();
  const js = await bundle();
  const css = readFileSync("app/globals.css", "utf8").replace(/^@import[^;]+;/m, "") + "\n" +
    readFileSync("app/components/live-orders-board.module.css", "utf8").replace(/:global\(([^()]+)\)/g, "$1");
  const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/usr/bin/chromium", chromium.executablePath()].find((path) => path && existsSync(path));
  assert(executablePath, "Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH");
  const browser = await chromium.launch({ executablePath, headless: true });

  try {
    for (const [width, height, theme, pathname] of [
      [320, 640, "light", "/admin/live-orders"],
      [390, 844, "dark", "/admin/live-orders"],
      [1920, 1080, "dark", "/admin/live-orders"],
      [390, 844, "light", "/employee/live-orders"],
      [1920, 1080, "light", "/employee/live-orders"],
    ]) {
      admin = pathname.startsWith("/admin");
      editing = true;
      const ctx = await browser.newContext({ viewport: { width, height } });
      try {
        const tab = await ctx.newPage();
        const viewportFit = () => tab.evaluate(() => {
          const frame = document.querySelector(".live-orders-page");
          const board = document.querySelector(".live-orders-board");
          return frame.scrollWidth <= frame.clientWidth + 1 && board.scrollWidth <= board.clientWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth;
        });
        await tab.route("**/*", async (r) => {
          const { pathname: path } = new URL(r.request().url());
          if (!routes[path]) return r.fulfill({ status: 404 });
          assert.equal(r.request().method(), "GET", "fixture must never perform a mutation");
          const html = renderToStaticMarkup(await routes[path]());
          // Structural shell mirrors app/global styles including the surrounding admin rail.
          const chrome = '<div class="app-content-shell">' + (admin
            ? '<div class="admin-layout-grid" style="display:grid;grid-template-columns:260px minmax(0,1fr);gap:12px"><aside class="admin-layout-sidebar">Admin sidebar</aside><section class="admin-layout-main" style="overflow:clip"><div class="admin-layout-topbar">Top bar</div><div class="admin-layout-content">'
            : '') + html + (admin ? '</div></section></div>' : '') + '</div>';
          return r.fulfill({ contentType: "text/html; charset=utf-8", body: '<!doctype html><html data-theme="' + theme + '"><meta name="viewport" content="width=device-width"><style>' +
            css + (admin ? '@media(max-width:850px){.admin-layout-grid{grid-template-columns:minmax(0,1fr)!important}.admin-layout-sidebar{display:none}}' : '') +
            '</style><body>' + chrome + '<script>' + js + '</script></body></html>' });
        });
        const board = tab.getByRole("region", { name: admin ? "Admin: Live Orders" : "Live Orders", exact: true });
        const toggle = (name) => tab.getByRole("button", { name, exact: true });
        await tab.goto("https://success-plus.test" + pathname);
        await toggle("Exit Fullscreen").waitFor();
        assert(await viewportFit(), "fullscreen board must not overflow horizontally");
        assert.equal(await board.locator("[data-order-phase]").count(), admin ? 34 : 33);
        assert(await board.getByText("Added to inventory", { exact: true }).first().isVisible());
        assert(await board.getByText("Vendor could not fulfill this part.", { exact: false }).first().isVisible());
        const [controlsBottom, boardTop] = await tab.evaluate(() => [
          document.querySelector(".live-orders-controls").getBoundingClientRect().bottom,
          document.querySelector(".live-orders-board").getBoundingClientRect().top,
        ]);
        assert(boardTop >= controlsBottom, "fullscreen controls must never overlap first order");
        await tab.waitForFunction(() => document.querySelector(".live-orders-board").scrollTop > 0);
        await toggle("Expand").click();
        await toggle("Refresh Now").click();
        assert.equal(await tab.evaluate(() => window.refreshCount), 1);
        await toggle("Auto-scroll On").click();
        const stoppedAt = await board.evaluate((node) => node.scrollTop);
        await tab.waitForTimeout(250);
        assert.equal(await board.evaluate((node) => node.scrollTop), stoppedAt);
        const capture = process.env.LIVE_ORDERS_FIXTURE_SCREENSHOT;
        if (capture && admin && width === 390) {
          await toggle("Minimize Controls").click();
          await board.evaluate((node) => { node.scrollTop = 0; });
          await tab.screenshot({ path: capture });
        }
        await toggle("Exit Fullscreen").click();
        await tab.getByRole("heading", { name: admin ? "Admin: Live Orders" : "Live Orders", exact: true }).waitFor();
        assert(await viewportFit(), "normal board must not overflow horizontally");
        if (admin) {
          const first = board.locator("[data-order-phase]").first();
          assert(await first.getByText("Hidden", { exact: true }).isVisible());
          assert.match(await first.textContent(), /Fixture Store South Main\s*·\s*#27/);
          assert(await first.getByText("$4.75", { exact: true }).isVisible());
          assert(await first.getByRole("button", { name: /^Show .* on user board/ }).isVisible());
          assert(await tab.getByRole("link", { name: "Order History" }).isVisible());
        } else {
          assert(await board.getByRole("button", { name: "Waiting for updates" }).isVisible());
          assert.equal(await board.getByText(/hardware 1$/).count(), 0, "employee must not see hidden order");
        }

        await toggle("Fullscreen Board").click();
        await toggle("Exit Fullscreen").waitFor();
        assert(await viewportFit(), "reentered fullscreen must not overflow");
        if (await tab.evaluate(() => Boolean(document.fullscreenElement))) {
          await tab.evaluate(() => document.exitFullscreen());
          await toggle("Fullscreen Board").waitFor();
          assert.equal(await tab.evaluate(() => document.documentElement.hasAttribute("data-live-orders-fullscreen")), false);
        } else {
          await toggle("Exit Fullscreen").click();
        }

        if (admin) {
          editing = false;
          await tab.reload();
          assert.equal(await board.getByRole("button", { name: /on user board/ }).count(), 0, "view-only role cannot change visibility");
        }
        console.log(`PASS ${pathname} ${width}x${height} ${theme}: native/fallback fullscreen, ordinary, scroll and refresh`);
      } finally { await ctx.close(); }
    }
    assert(queries.some((query) => query.where.hiddenFromUserLiveBoard === false));
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
