/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS fixture loads TSX with tsx. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const Module = require("node:module");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { chromium } = require("playwright-core");
const { Permission: P } = require("@prisma/client");

const date = new Date("2026-12-04T12:00:00Z");
const id = "PART" + "0123456789".repeat(10);
const fileName = id + ".pdf";
const location = { id: "store1", name: "Blountville", active: true, receiptEnabled: true, locationNumber: "05" };
const user = { id: "tech1", active: true, name: "Fixture Tech", email: "tech@example.test", location, allowedLocations: [], uiPreferences: null };
const session = { user: { email: user.email } };
let rights = [];
let wantEmpty = false;
let receiptWhere;
const checkoutRow = {
  id: "ticket-" + id, createdAt: date, status: "INVOICED", storeName: location.name, skuSnapshot: id,
  partNumberSnapshot: id, nameSnapshot: "Oven control board", quantity: 3, needToOrderMore: true, createdByName: user.name,
  vendorSnapshot: "Vendor", costSnapshot: 22, priceSnapshot: 30, invoiceId: "invoice1", invoicedAt: date,
  note: "Fixture note about the checked out part", voidedAt: null, voidNote: null,
};
const receiptRow = {
  id: "receipt1", receiptDate: date, createdAt: date, location, createdByUser: user, billedBackVendor: "Fixture vendor",
  areas: [], amountCents: 12345, notes: "Fixture purchase note",
  files: [{ id: "file1", fileName, url: "https://fixture.test/file", createdAt: date }],
};

const renderLink = ({ href, children, style }) => createElement("a", { href, style }, children);
const classes = new Proxy({}, { get: (_, key) => key === "__esModule" ? false : "fixture-" + key });
const originals = Module._load;
Module._load = function (name, ...args) {
  const mocks = {
    "next/link": renderLink,
    "next/navigation": { redirect: (href) => { throw Error("redirect:" + href); } },
    "next-auth": { getServerSession: async () => session },
    "@/app/lib/auth": { authOptions: {} },
    "@/app/lib/permissions": {
      hasAnyPermission: (p, required) => required.some((v) => p.permissions.has(v)),
      loadUserPermissions: async () => ({ allowAll: false, permissions: new Set(rights) }),
    },
    "@/app/lib/prisma": { prisma: {
      user: { findUnique: async () => user, findMany: async () => [user] },
      location: { findMany: async () => [location] },
      partsCheckoutTicket: { findMany: async () => wantEmpty ? [] : [checkoutRow] },
      importJob: { findMany: async () => [] },
    } },
    "@/app/lib/workflow-foundations": { getCompatDb: () => ({ receiptEntry: { findMany: async ({ where }) => { receiptWhere = where; return wantEmpty ? [] : [receiptRow]; } } }) },
    "@/app/components/LiveInventorySearchField": (props) => createElement("input", props),
    "./BulkHistoricalReceiptUploader": () => null,
    "./ReceiptDropzone": () => null,
    "./ReceiptRowFileUploader": () => createElement("button", { type: "button" }, "Upload attachment"),
    "../history-responsive.module.css": classes,
    "../../history-responsive.module.css": classes,
  };
  return Object.hasOwn(mocks, name) ? mocks[name] : originals.call(this, name, ...args);
};
const routes = [
  ["/maintenance/checkout/history", require("../app/maintenance/checkout/history/page.tsx").default, [P.VIEW_CHECKOUT], "Checkout history results", id, "View invoice", "/admin/invoices/invoice1/print?autoprint=1", "No checkout history records"],
  ["/maintenance/receipts", require("../app/maintenance/receipts/page.tsx").default, [P.VIEW_RECEIPTS], "Receipt entries results", fileName, "View Entry", "/maintenance/receipts/receipt1", "No receipt entries yet"],
];
Module._load = originals;

(async () => {
  const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/usr/bin/chromium", chromium.executablePath()].find((path) => path && existsSync(path));
  assert(executablePath, "Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH for browser checks");
  const browser = await chromium.launch({ executablePath, headless: true });
  const css = readFileSync("app/globals.css", "utf8") + "\n" + readFileSync("app/maintenance/history-responsive.module.css", "utf8").replace(/\.([a-zA-Z_][\w-]*)/g, ".fixture-$1");
  try {
    for (const [path, render, permissions, region, identifier, action, target, empty] of routes) {
      rights = [];
      await assert.rejects(render({ searchParams: Promise.resolve({}) }), { message: "redirect:/maintenance" });
      rights = permissions;
      if (path === "/maintenance/receipts") {
        await render({ searchParams: Promise.resolve({}) });
        assert.deepEqual(receiptWhere.locationId, { in: [location.id] });
        await render({ searchParams: Promise.resolve({ locationId: location.id }) });
        assert.deepEqual(receiptWhere.locationId, { in: [location.id], equals: location.id });
        await render({ searchParams: Promise.resolve({ locationId: "outside-assignment" }) });
        assert.deepEqual(receiptWhere.locationId, { in: [location.id], equals: "outside-assignment" });
      }
      const renderHtml = async () => "<!doctype html><html><meta name='viewport' content='width=device-width'><style>" + css + "</style>" + renderToStaticMarkup(await render({ searchParams: Promise.resolve({}) })) + "</html>";
      const page = await browser.newPage();
      await page.route("https://fixture.test" + path, async (r) => r.fulfill({ contentType: "text/html", body: await renderHtml() }));
      try {
        for (const width of [320, 670, 1280]) {
          wantEmpty = false;
          await page.setViewportSize({ width, height: 900 });
          await page.goto("https://fixture.test" + path);
          const results = page.getByRole("region", { name: region, exact: true });
          assert.strictEqual(await results.getByRole("table").evaluate((t) => getComputedStyle(t).display), width <= 760 ? "block" : "table");
          assert.strictEqual(await results.getByRole("link", { name: action, exact: true }).getAttribute("href"), target);
          assert(await results.getByText(identifier, { exact: true }).first().isVisible());
          if (width <= 760) {
            assert(await results.locator(".fixture-fieldName").first().isVisible());
            assert(await results.getByText(identifier, { exact: true }).first().evaluate((el) => getComputedStyle(el).whiteSpace === "nowrap"));
            assert(await results.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "mobile cards themselves should fit their region");
          }
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "page must not overflow horizontally");
        }
        wantEmpty = true;
        await page.goto("https://fixture.test" + path);
        assert(await page.getByText(empty, { exact: false }).isVisible());
        console.log("PASS", path, "permissions, mobile cards, intact identifiers, desktop table, actions and empty state");
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exitCode = 1; });
