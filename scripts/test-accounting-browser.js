// Exercise the Accounting read-only entry point, old invoice queue and print endpoints with synthetic records.
/* eslint-disable @typescript-eslint/no-require-imports -- Browser fixture uses a CommonJS Prisma/mock harness. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const { createElement, isValidElement } = require("react");
const { renderToString } = require("react-dom/server");
const { build } = require("esbuild");
const { chromium } = require("playwright-core");
const { Permission } = require("@prisma/client");

const site = "https://accounting-fixture.local";
const css = fs.readFileSync("app/globals.css", "utf8").replace('@import "tailwindcss";', "")
  + fs.readFileSync("app/admin/accounting/accounting.module.css", "utf8").replace(/:global\((html(?:[^()]|:not\([^()]*\))*)\)/g, "$1")
  + fs.readFileSync("app/admin/invoices/review/review.module.css", "utf8");
const date = new Date("2026-10-14T14:00:00Z");
const lastBatchId = "invoice-fixture-1";
const work = [
  { id: "wo-fixture-1", workOrderNumber: "WO-101", locationId: "one", location: { name: "Sample Store A" } },
  { id: "wo-fixture-2", workOrderNumber: "WO-102", locationId: "one", location: { name: "Sample Store A" } },
  { id: "wo-fixture-3", workOrderNumber: "WO-103", locationId: "two", location: { name: "Sample Store B" } },
].map((row) => ({ ...row, createdAt: date, status: "SUBMITTED", equipmentAreas: [], notes: "Fixture repair", startTime: null, endTime: null, startingMileage: null, endingMileage: null }));
const invoice = {
  id: lastBatchId,
  storeId: "one",
  storeName: "Sample Store A",
  storeNumber: "01",
  vendor: "AMERICAN_PLUS",
  vendorNumber: "A123",
  createdAt: date,
  invoiceDate: date,
  status: "ISSUED",
  total: 42,
  _count: { lines: 1 },
};
let currentPermissions = new Set();
let session = { user: { id: "fixture-operator", email: "office@example.test" } };
let queryReads = 0;
const workReads = [];
const invoiceReads = [];
const invoiceActions = () => { throw Error("Fixture may not execute any invoice mutations"); };
const perms = () => ({ allowAll: false, permissions: currentPermissions });
const getPerms = async () => perms();
const loaded = () => {
  const original = Module._load;
  const classes = new Proxy({}, { get: (_, property) => String(property) });
  const mock = {
    "next-auth": { getServerSession: async () => session },
    "next/navigation": { redirect: (path) => { throw Object.assign(Error("Fixture redirect: " + path), { path }); } },
    "next/link": ({ children, ...attrs }) => createElement("a", attrs, children),
    "next/headers": {
      cookies: async () => ({ get: () => ({ value: JSON.stringify({ ids: [lastBatchId], createdAt: date.toISOString() }) }) }),
    },
    "@/app/lib/admin-access": { canAccessAdmin: async () => Boolean(session) },
    "@/app/lib/auth": { authOptions: {} },
    "@/app/lib/permissions": { loadUserPermissions: getPerms, hasAnyPermission: (p, choices) => choices.some((choice) => p.permissions.has(choice)) },
    "@/app/lib/prisma": { prisma: {
      location: { findMany: async () => [{ id: "one", name: "Sample Store A", active: true }, { id: "two", name: "Sample Store B", active: false }] },
      workOrder: { findMany: async ({ where }) => {
        queryReads++;
        workReads.push(where);
        if (where.id?.in) return work.filter((row) => where.id.in.includes(row.id));
        return work.filter((row) => !where.locationId || row.locationId === where.locationId)
          .filter((row) => !where.OR || where.OR.some((clause) => (clause.notes && row.notes.includes(clause.notes.contains))
            || (clause.workOrderNumber && row.workOrderNumber.includes(clause.workOrderNumber.contains))))
          .filter((row) => (!where.createdAt?.gte || row.createdAt >= where.createdAt.gte) && (!where.createdAt?.lt || row.createdAt < where.createdAt.lt));
      } },
      invoice: {
        count: async () => 1,
        findMany: async ({ where }) => {
          invoiceReads.push(where);
          if (where.status === "DRAFT") return [{ ...invoice, id: "manual-draft-one", status: "DRAFT" }];
          return [invoice];
        },
      },
      invoiceLine: { deleteMany: invoiceActions },
      partsCheckoutTicket: {
        groupBy: async ({ where }) => {
          invoiceReads.push(where);
          return [{ storeId: "one", storeName: "Sample Store A", _count: { _all: 2 } }];
        },
        count: async () => 0,
        findFirst: async () => null,
      },
    } },
    "./accounting.module.css": { __esModule: true, default: classes },
    "./actions": { createInvoicesForWindow: invoiceActions, refreshOpenTicketCostSnapshots: invoiceActions },
    "./InvoiceSelectionWiring": () => null,
    "./review.module.css": { __esModule: true, default: classes },
    "../actions": {
      createInvoicesForWindow: invoiceActions,
      reviewInvoicesForWindow: async () => ({
        fingerprint: "f".repeat(64),
        groups: [{ storeId: "one", storeName: "Sample Store A", storeNumber: "01", vendor: "AMERICAN_PLUS",
          invoiceDate: date, checkoutCount: 2, draftCount: 1, hasExistingDraft: true, generatedDraftCount: 0, subtotal: 4200, tax: 420, total: 4620 }],
      }),
    },
  };
  Module._load = function (name, ...args) {
    return Object.hasOwn(mock, name) ? mock[name] : original.call(this, name, ...args);
  };
  try {
    return {
      AccountingPage: require("../app/admin/accounting/page").default,
      InvoicePage: require("../app/admin/invoices/page").default,
      ReviewPage: require("../app/admin/invoices/review/page").default,
      Print: require("../app/admin/work-orders/print/route").GET,
      WorkSelection: require("../app/admin/accounting/work-order-selection").default,
    };
  } finally { Module._load = original; }
};
function findProps(node, component) {
  if (Array.isArray(node)) return node.map((child) => findProps(child, component)).find(Boolean);
  if (!isValidElement(node)) return undefined;
  return node.type === component ? node.props : findProps(node.props.children, component);
}

async function main() {
  const { AccountingPage, InvoicePage, ReviewPage, Print, WorkSelection } = loaded();
  const bundle = await build({
    stdin: { contents: `
      import React, { useEffect } from "react";
      import { hydrateRoot } from "react-dom/client";
      import WorkOrderSelection from "./app/admin/accounting/work-order-selection";
      const host = document.getElementById("accounting-work-order-results");
      function HydratedSelection(props) {
        useEffect(() => { host.dataset.fixtureHydrated = "true"; }, []);
        return <WorkOrderSelection {...props} />;
      }
      if (host) hydrateRoot(host, <HydratedSelection {...JSON.parse(document.getElementById("fixture-props").textContent)} />);
    `, loader: "tsx", resolveDir: process.cwd() },
    jsx: "automatic", bundle: true, write: false, platform: "browser",
    plugins: [{ name: "fixture-imports", setup(bundler) {
      bundler.onResolve({ filter: /(^next\/link|accounting\.module\.css)$/ }, ({ path }) => ({ path, namespace: "fixture" }));
      bundler.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => path.endsWith(".css")
        ? { contents: "export default new Proxy({}, { get: (_, name) => String(name) });" }
        : { contents: 'export default function Link({children, ...attrs}) { return <a {...attrs}>{children}</a>; }', loader: "jsx", resolveDir: process.cwd() });
    } }],
  });

  // Verify that unauthorized or signed-out requests cannot read data or render links.
  await assert.rejects(AccountingPage({}), { path: "/" });
  assert.equal(queryReads, 0);
  session = null;
  await assert.rejects(AccountingPage({}), { path: "/login" });
  session = { user: { id: "fixture-operator", email: "office@example.test" } };

  currentPermissions = new Set([Permission.ADMIN_VIEW_ITEMS]);
  const reportsOnly = renderToString(await AccountingPage({}));
  assert.match(reportsOnly, /Location Charges/);
  assert.doesNotMatch(reportsOnly, /Find a work order|Review Invoice Batch|Travel Log/);
  assert.equal(queryReads, 0);
  currentPermissions = new Set([Permission.ADMIN_VIEW_WORK_ORDERS]);
  const workOnly = renderToString(await AccountingPage({}));
  assert.match(workOnly, /Find a work order/);
  assert.match(workOnly, /Mileage &amp; Labor/);
  assert.doesNotMatch(workOnly, /Review Invoice Batch|Location Charges/);
  currentPermissions = new Set([Permission.ADMIN_VIEW_WORK_ORDERS, Permission.ADMIN_EDIT_ITEMS]);

  const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/tmp/chromium", "/usr/bin/chromium"]
    .find((candidate) => candidate && fs.existsSync(candidate)) || await require("@sparticuz/chromium").executablePath();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    for (const width of [320, 768, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.route(site + "/**", async (route) => {
        try {
          assert.equal(route.request().method(), "GET", "No writes from Accounting or linked fixtures");
          const url = new URL(route.request().url());
          const searchParams = Promise.resolve(Object.fromEntries(url.searchParams));
          if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
          if (url.pathname === "/admin/work-orders/print") {
            const result = await Print(new Request(url));
            return route.fulfill({ status: result.status, contentType: "text/html", body: await result.text() });
          }
          let content;
          if (url.pathname === "/admin/invoices") {
            content = renderToString(await InvoicePage({ searchParams }));
          } else if (url.pathname === "/admin/invoices/review") {
            content = renderToString(await ReviewPage({ searchParams }));
          } else {
            assert.equal(url.pathname, "/admin/accounting");
            const screen = await AccountingPage({ searchParams });
            const props = findProps(screen, WorkSelection);
            content = renderToString(screen) + `<script type="application/json" id="fixture-props">${JSON.stringify(props ?? {}).replace(/</g, "\\u003c")}</script><script src="/fixture.js"></script>`;
          }
          return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box}body{margin:8px}' + css + '</style><body class="app-body">' + content });
        } catch (e) {
          errors.push(String(e));
          return route.fulfill({ status: 500, body: String(e) });
        }
      });
      const start = site + "/admin/accounting?from=2026-10-01&to=2026-10-31&vendor=AMERICAN_PLUS";
      await page.goto(start);
      assert(await page.getByRole("heading", { name: "Accounting", exact: true }).isVisible());
      const palettes = [];
      for (const theme of ["light", "dark"]) {
        // Force a saved preference opposite to the system setting and verify it still wins.
        await page.emulateMedia({ colorScheme: theme === "light" ? "dark" : "light" });
        const palette = await page.evaluate((theme) => {
          document.documentElement.dataset.theme = theme;
          const panel = getComputedStyle(document.querySelector(".panel"));
          const primary = getComputedStyle(document.querySelector(".primary"));
          const queue = getComputedStyle(document.querySelector(".queue p"));
          const queueSurface = getComputedStyle(document.querySelector(".queue")).backgroundColor;
          const outlineAction = getComputedStyle(document.querySelector(".invoiceActions > .outlineAccent"));
          const panelHeading = getComputedStyle(document.querySelector(".panel h2"));
          const workPanel = document.querySelector('[aria-labelledby="accounting-work-orders"]').getBoundingClientRect();
          const invoicePanel = document.querySelector('[aria-labelledby="accounting-invoices"]').getBoundingClientRect();
          const panelLuminance = (color) => {
            const channels = color.match(/\d+/g).slice(0, 3).map((n) => Number(n) / 255);
            return channels.map((v) => v <= 0.04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
              .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
          };
          const contrast = (fg, bg) => {
            const values = [panelLuminance(fg), panelLuminance(bg)];
            return (Math.max(...values) + .05) / (Math.min(...values) + .05);
          };
          return {
            surface: panel.backgroundColor,
            scheme: getComputedStyle(document.documentElement).colorScheme,
            surfaceLightness: panelLuminance(panel.backgroundColor),
            mainContrast: contrast(panel.color, panel.backgroundColor),
            secondaryContrast: contrast(queue.color, queueSurface),
            outlineContrast: contrast(outlineAction.color, outlineAction.backgroundColor),
            headingContrast: contrast(panelHeading.color, panel.backgroundColor),
            panelsBalanced: Math.abs(workPanel.top - invoicePanel.top) < 1 && Math.abs(workPanel.height - invoicePanel.height) < 1,
            buttonContrast: contrast(primary.color, primary.backgroundColor),
            noOverflow: document.documentElement.scrollWidth <= innerWidth,
          };
        }, theme);
        assert.equal(palette.scheme, theme);
        assert(palette.mainContrast >= 4.5 && palette.secondaryContrast >= 4.5 && palette.buttonContrast >= 4.5
          && palette.outlineContrast >= 4.5 && palette.headingContrast >= 4.5,
          JSON.stringify({ theme, palette }));
        assert(palette.noOverflow);
        if (width === 1280) assert(palette.panelsBalanced);
        if (width === 1280 && process.env.SCREEN_PREVIEW_DIR) {
          await page.addStyleTag({ content: "body{margin:0;padding:18px;background:var(--background);color:var(--foreground);font-family:system-ui,sans-serif} .screen{max-width:1040px;margin:0 auto}" });
          await page.screenshot({ path: process.env.SCREEN_PREVIEW_DIR + "/Success_Plus_Streamlined_Accounting_" + theme + ".png", clip: { x: 100, y: 0, width: 1080, height: 780 } });
        }
        palettes.push(palette);
      }
      assert(palettes[0].surfaceLightness > palettes[1].surfaceLightness);
      assert(await page.getByRole("button", { name: "Print Selected" }).isDisabled());
      await page.getByRole("combobox", { name: "Store", exact: true }).selectOption("one");
      await page.getByRole("searchbox", { name: "Find a work order" }).fill("WO-10");
      await page.getByRole("button", { name: "Find", exact: true }).click();
      assert.equal(new URL(page.url()).searchParams.get("locationId"), "one");
      assert.equal(new URL(page.url()).searchParams.get("q"), "WO-10");
      assert.equal(await page.getByRole("link", { name: /View WO-103/ }).count(), 0);
      assert.equal(await page.getByRole("link", { name: /View WO-101/ }).getAttribute("href"), "/admin/work-orders/wo-fixture-1");
      await page.locator('#accounting-work-order-results[data-fixture-hydrated="true"]').waitFor();
      await page.getByRole("checkbox", { name: /Select WO-101/ }).check();
      await page.getByRole("checkbox", { name: /Select WO-102/ }).check();
      await page.getByRole("link", { name: "Print Selected", exact: true }).click();
      assert.deepEqual(workReads.at(-1), { id: { in: ["wo-fixture-1", "wo-fixture-2"] } });
      assert.equal(await page.getByText("Work Order WO-103", { exact: true }).count(), 0);
      await page.goBack();
      await page.getByRole("link", { name: /Print WO-101/ }).click();
      assert.deepEqual(workReads.at(-1), { id: { in: ["wo-fixture-1"] } });
      await page.goBack();
      assert.equal(new URL(await page.getByRole("link", { name: "Location Charges", exact: true }).getAttribute("href"), site).searchParams.get("locationId"), "one");
      assert.match(await page.getByRole("link", { name: "Work Order Costs", exact: true }).getAttribute("href"), /^\/admin\/reports\/work-order-costs\?from=2026-10-01/);
      assert.match(await page.getByRole("link", { name: "Mileage & Labor", exact: true }).getAttribute("href"), /^\/admin\/travel-log\?/);
      await page.getByRole("link", { name: "View Pending by Store and Vendor" }).click();
      assert.equal(new URL(page.url()).hash, "#invoice-pending");
      assert.equal(new URL(page.url()).searchParams.get("locationId"), null);
      assert.match(await page.locator("#invoice-pending").textContent(), /Sample Store A/);
      assert.match(await page.locator("#invoice-pending").textContent(), /Pending manual invoices/);
      assert(invoiceReads.some((where) => where.vendorSnapshot === "AMERICAN_PLUS" && where.createdAt?.gte));
      await page.goBack();
      await page.getByRole("link", { name: "Review Invoice Batch", exact: true }).click();
      assert.equal(new URL(page.url()).pathname, "/admin/invoices/review");
      assert.equal(new URL(page.url()).searchParams.get("locationId"), null);
      assert.equal(await page.locator('select[name="vendor"]').inputValue(), "AMERICAN_PLUS");
      assert.equal(await page.locator('input[name="from"]').inputValue(), "2026-10-01");
      assert.equal(await page.locator('input[name="to"]').inputValue(), "2026-10-31");
      assert(await page.getByRole("heading", { name: "#01 Sample Store A" }).isVisible());
      assert(await page.getByText("$46.20", { exact: true }).first().isVisible());
      assert(await page.getByRole("button", { name: "Generate Reviewed Batch", exact: true }).isVisible());
      if (width === 768 && process.env.INVOICE_REVIEW_FIXTURE_SCREENSHOT) {
        await page.evaluate(() => {
          document.documentElement.style.setProperty("--font-sora-sans", "system-ui");
          document.documentElement.setAttribute("data-theme", "light");
        });
        await page.screenshot({ path: process.env.INVOICE_REVIEW_FIXTURE_SCREENSHOT, fullPage: true });
      }
      await page.goBack();
      await page.getByRole("link", { name: "Undo Last Generated", exact: true }).click();
      assert.equal(new URL(page.url()).hash, "#invoice-last-batch");
      assert(await page.locator("#invoice-last-batch").getByRole("button", { name: "Undo last generated" }).isVisible());
      assert.match(await page.locator("#invoice-last-batch").getByRole("link", { name: "Reprint last batch" }).getAttribute("href"), /print-batch\?ids=invoice-fixture-1/);
      assert.match(await page.locator("#invoice-last-batch").getByRole("link", { name: "Export last batch" }).getAttribute("href"), /passport-export\?ids=invoice-fixture-1/);
      await page.goBack();
      await page.getByRole("link", { name: "Recent Invoices, Print & Export", exact: true }).click();
      assert.equal(new URL(page.url()).hash, "#invoice-history");
      assert.match(await page.locator("#invoice-history").textContent(), /Sample Store A/);
      await page.goto(site + "/admin/accounting?from=2026-11-01&to=2026-10-01");
      assert(await page.getByRole("alert").isVisible());
      assert.equal(await page.getByRole("link", { name: "Review Invoice Batch", exact: true }).count(), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log("Accounting filters, gated links, existing invoices and selected/individual print passed in light and dark at 320, 768 and 1280 px.");
  } finally { await browser.close(); }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
