/* eslint-disable @typescript-eslint/no-require-imports -- React server component loader for isolated browser fixtures. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const Module = require("node:module");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { chromium } = require("playwright-core");
const { Permission } = require("@prisma/client");

const themeCss = readFileSync("app/globals.css", "utf8").replace(/^@import[^;]+;\s*/, "");
const technician = "technician-test";
const store = { id: "current-store", name: "Current Store", active: true, receiptEnabled: true };
const fixtureDate = new Date("2026-12-01T14:00:00.000Z");
const archivedStore = { id: "archived-store", name: "Archived Store With a Longer Name" };
const workOrder = {
  id: "work-fixture", workOrderNumber: 15, createdByUserId: technician, status: "SUBMITTED", createdAt: fixtureDate,
  updatedAt: fixtureDate, startTime: fixtureDate, endTime: fixtureDate, location: archivedStore, locationId: archivedStore.id,
  notes: "Synthetic test note", equipmentAreas: [], startingMileage: 110, endingMileage: 120,
};
const item = { id: "part-fixture", sku: "PART-12345", partNumber: "PART-123-REPLACEMENT", labelNumber: 777, name: "Long Replacement Part Name", onHandQty: 8 };
const permissions = new Set([
  Permission.VIEW_WORK_ORDERS, Permission.CREATE_WORK_ORDERS, Permission.UPDATE_OWN_WORK_ORDERS,
  Permission.SUBMIT_OWN_WORK_ORDERS, Permission.VIEW_CHECKOUT, Permission.CREATE_CHECKOUT, Permission.VIEW_LIVE_ORDERS,
]);
let activeOrder = false;

function getPages() {
  const db = {
    user: {
      findUnique: async () => ({ id: technician, active: true, location: store, allowedLocations: [], nextWorkOrderStartingMileage: null }),
      findMany: async () => [],
    },
    workOrder: { findMany: async () => [workOrder], findFirst: async () => activeOrder ? { ...workOrder, status: "DRAFT", endTime: null } : null },
    item: { findMany: async ({ select }) => [
      Object.fromEntries(Object.entries(item).filter(([key]) => select?.[key])),
    ] },
    location: { findMany: async () => [store] },
    partsCheckoutTicket: { findMany: async () => [] },
    inventoryOrder: { findMany: async () => ["ORDERED", "ARRIVED", "ADDED_TO_INVENTORY", "CANCELLED"].map((status, idx) => ({
      id: `fixture-order-${idx}`, status, orderedAt: fixtureDate, addedToInventoryAt: null, cancelledAt: null,
      cancelReason: "Sample reason", quantity: idx + 1, item: { sku: `SAMPLE-${idx}`, name: `Sample part ${idx + 1}` },
    })) },
  };
  const boardClasses = new Proxy({}, { get: (_target, key) => key === "__esModule" ? false : "board-fixture-" + key });
  const mock = {
    "./live-orders-board.module.css": boardClasses,
    "next-auth": { getServerSession: async () => ({ user: { email: "tech@example.test", id: technician } }) },
    "next/navigation": { useRouter: () => ({ replace() {} }), usePathname: () => "/maintenance/inventory" },
    "next/link": ({ href, children, "aria-label": ariaLabel }) => createElement("a", { href, "aria-label": ariaLabel }, children),
    "@/app/lib/auth": { authOptions: {} },
    "@/app/lib/app-config": { loadAppConfig: async () => ({ config: { liveOrdersAddedRetentionDays: 3 } }) },
    "@/app/lib/prisma": { prisma: db },
    "@/app/lib/permissions": {
      loadUserPermissions: async () => ({ allowAll: false, permissions }),
      hasAnyPermission: (perms, keys) => keys.some((key) => perms.permissions.has(key)),
    },
    "@/app/lib/work-order-equipment": {
      listWorkOrderEquipmentCategories: async () => [],
      listChecklistItems: async () => [],
      listChecklistSelectionsForWorkOrders: async () => [],
      groupChecklistItemsByArea: () => ({}),
      groupChecklistSelectionsByWorkOrder: () => ({}),
      buildChecklistItemIdSet: () => new Set(),
      formatChecklistSelectionSummary: () => "",
    },
    "@/app/admin/inventory-orders/ItemPicker": ({ name, items }) => createElement("input", {
      name, "aria-label": "Part picker", defaultValue: items[0]?.id ?? "",
      "data-fixture-label-number": items[0]?.labelNumber,
    }),
    "@/app/components/WorkOrderEquipmentSelector": () => null,
    "@/app/components/WorkOrderNotes": ({ initialNotes }) => createElement("textarea", { name: "notes", defaultValue: initialNotes }),
  };
  const original = Module._load;
  Module._load = function (name, ...args) {
    return Object.hasOwn(mock, name) ? mock[name] : original.call(this, name, ...args);
  };
  try {
    return {
      "/maintenance": require("../app/maintenance/page.tsx").default,
      "/maintenance/work-orders": require("../app/maintenance/work-orders/page.tsx").default,
      "/maintenance/checkout": require("../app/maintenance/checkout/page.tsx").default,
      "/maintenance/inventory": require("../app/maintenance/inventory/page.tsx").default,
      "/employee/live-orders": require("../app/employee/live-orders/page.tsx").default,
    };
  } finally {
    Module._load = original;
  }
}

async function run() {
  const pages = getPages();
  const boardCss = require("node:fs").readFileSync("app/components/live-orders-board.module.css", "utf8")
    .replace(/:global\(([^()]+)\)|\.([a-zA-Z_][\w-]*)/g, (_match, global, local) =>
      global ?? ".board-fixture-" + local);
  const executablePath = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/tmp/chromium", "/usr/bin/chromium",
    "/usr/bin/google-chrome", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", chromium.executablePath(),
  ].find((candidate) => candidate && existsSync(candidate));
  assert(executablePath, "Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH");
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await browser.newPage();
    let fixtureError;
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (!pages[url.pathname]) return route.fulfill({ status: 404 });
      try {
        assert.equal(route.request().method(), "GET", "No write actions should be sent by a layout fixture");
        activeOrder = url.searchParams.has("active");
        const view = await pages[url.pathname]({ searchParams: Promise.resolve(Object.fromEntries(url.searchParams)) });
        return await route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
            + '<style>body{margin:0;font-family:system-ui,sans-serif}' + themeCss + boardCss + '</style></head><body><div class="app-content-shell">'
            + renderToStaticMarkup(view) + '</div></body></html>',
        });
      } catch (error) {
        fixtureError = error;
        return route.fulfill({ status: 500, body: String(error) });
      }
    });
    async function visit(path) {
      await page.goto("https://layout-fixture.test" + path);
      if (fixtureError) throw fixtureError;
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "page must not scroll sideways: " + path);
    }

    for (const width of [320, 768, 1180]) {
      await page.setViewportSize({ width, height: 900 });

      await visit("/maintenance");
      assert.equal(await page.getByRole("heading", { name: "Daily work" }).count(), 1);
      assert.equal(await page.getByRole("link", { name: /Temperature Dashboard/ }).count(), 0);
      const card = page.getByRole("link", { name: /View Current Inventory/ });
      assert((await card.boundingBox()).height >= 44);

      await visit("/maintenance/work-orders?active=1");
      assert.equal(await page.locator('input[name="endingMileage"]:visible').count(), 1);
      assert.equal(await page.getByRole("button", { name: "End Day" }).count(), 1);
      assert.equal(await page.locator(".maintenance-work-history tbody tr").evaluate((row) => getComputedStyle(row).display),
        width <= 860 ? "grid" : "table-row");
      const row = page.getByRole("table", { name: "My work order records" }).locator("tbody tr");
      await row.locator("summary").click();
      assert.equal(await row.locator('select[name="locationId"]').inputValue(), archivedStore.id);
      if (width === 320) {
        const fields = page.locator(".maintenance-work-fields").first();
        assert.equal((await fields.evaluate((el) => getComputedStyle(el).gridTemplateColumns)).split(" ").length, 1);
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

      await visit("/maintenance/checkout");
      assert.equal(await page.locator(".parts-station-heading.sp-module-title h1").innerText(), "Parts Checkout");
      for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), theme);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      assert.equal(await page.locator('form[action="/api/maintenance/checkout"]').count(), 1);
      assert.equal(await page.locator('input[name="itemId"]').getAttribute("data-fixture-label-number"), "777");
      await page.getByText("Return a part to inventory", { exact: true }).click();
      assert.equal(await page.locator('form[action="/api/maintenance/checkout/return"]:visible').count(), 1);
      assert.equal(await page.locator('input[name="returnItemId"]').getAttribute("data-fixture-label-number"), "777");
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

      await visit("/maintenance/inventory?q=replacement");
      assert.match(await page.locator("section").innerText(), /1 part on this page for replacement/i);
      assert.match(await page.getByRole("listitem").innerText(), /8 on hand/);
      assert(!await page.locator('form[method="post"]').count());
      if (width > 320) {
        await visit("/employee/live-orders");
        assert(await page.getByRole("heading", { name: "Live Orders" }).isVisible());
        assert(await page.getByRole("button", { name: "Fullscreen Board" }).isVisible());
        assert.equal(await page.getByRole("button", { name: "Notify me", exact: true }).count(), 2);
        await page.evaluate(() => { document.documentElement.dataset.liveOrdersFullscreen = "true"; });
        assert.equal(await page.getByRole("heading", { name: "Live Orders" }).isVisible(), false);
        assert.equal(await page.getByRole("button", { name: "Notify me", exact: true }).count(), 0);
        for (const [phase, label] of [
          ["ORDERED", "Ordered"], ["ARRIVED", "Arrived"], ["ADDED_TO_INVENTORY", "Added to inventory"], ["CANCELLED", "Cancelled"],
        ]) {
          const card = page.locator(`[data-order-phase="${phase}"]`);
          assert.equal(await card.count(), 1);
          assert(await card.locator(".board-fixture-status").getByText(label, { exact: true }).isVisible());
        }
        assert.equal(await page.locator(".live-orders-board").evaluate((board) => getComputedStyle(board).overflowY), "auto");
      }
      console.log("PASS maintenance hub, inventory, work orders, checkout and applicable Live Orders display checks at " + width + "px");
    }
  } finally {
    await browser.close();
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
