// Render the actual history page/navigation against synthetic accounts and work orders.
/* eslint-disable @typescript-eslint/no-require-imports -- This CommonJS harness registers tsx first. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const Module = require("node:module");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { chromium } = require("playwright-core");
const { Permission } = require("@prisma/client");

const technician = "tech-fixture";
const store = { id: "store-now", name: "Assigned Store", active: true, receiptEnabled: true };
const historicStore = { id: "store-history", name: "Historical Store" };
const timestamp = new Date("2026-12-01T14:00:00.000Z");
const orders = Array.from({ length: 28 }, (_, n) => ({
  id: "work-" + String(n + 1).padStart(3, "0"), workOrderNumber: n + 1, createdByUserId: technician,
  status: "SUBMITTED", createdAt: timestamp, updatedAt: timestamp, startTime: timestamp, endTime: timestamp,
  location: historicStore, locationId: historicStore.id, notes: "Fixture only", equipmentAreas: [],
  startingMileage: 110, endingMileage: 115,
}));
orders.push({ ...orders[0], id: "foreign-order", createdByUserId: "another-user" });
let currentPermissions = new Set([Permission.VIEW_WORK_ORDERS, Permission.UPDATE_OWN_WORK_ORDERS]);

const fixtures = {
  user: {
    async findUnique() {
      return { id: technician, email: "tech@example.test", active: true, location: store, allowedLocations: [], nextWorkOrderStartingMileage: null };
    },
  },
  notification: { async count() { return 0; } },
  workOrder: {
    async findFirst({ where, orderBy }) {
      assert.equal(where.createdByUserId, technician);
      if (where.status === "DRAFT") return null;
      if (where.id) return orders.find((o) => o.createdByUserId === technician && o.id === where.id) ?? null;
      assert.deepEqual(orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
      return orders.filter((o) => o.createdByUserId === technician).sort((a, b) => b.id.localeCompare(a.id))[0];
    },
    async findMany({ where, orderBy, take }) {
      assert.equal(where.createdByUserId, technician);
      assert.deepEqual(orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
      assert.equal(take, 26);
      const boundary = where.OR?.[1]?.id?.lt;
      return orders.filter((o) => o.createdByUserId === technician && (!boundary || o.id < boundary))
        .sort((a, b) => b.id.localeCompare(a.id)).slice(0, take);
    },
  },
};

function readComponents() {
  const original = Module._load;
  const mock = {
    "next-auth": { getServerSession: async () => ({ user: { email: "tech@example.test", id: technician } }) },
    "next/script": () => null,
    "next/link": ({ href, children, className, style }) => createElement("a", { href, className, style }, children),
    "@/app/lib/auth": { authOptions: {} },
    "@/app/lib/prisma": { prisma: fixtures },
    "@/app/lib/permissions": {
      loadUserPermissions: async () => ({ allowAll: false, permissions: currentPermissions }),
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
    "@/app/admin/inventory-orders/ItemPicker": () => null,
    "@/app/components/WorkOrderEquipmentSelector": () => null,
    "@/app/components/WorkOrderNotes": () => null,
    "@/app/components/LogoutSlot": () => null,
    "@/app/components/SignOutButton": () => null,
    "@/app/components/NotificationBadge": () => null,
  };
  Module._load = function (name, ...args) {
    return Object.hasOwn(mock, name) ? mock[name] : original.call(this, name, ...args);
  };
  try {
    return {
      workOrders: require("../app/maintenance/work-orders/page.tsx").default,
      checkout: require("../app/maintenance/checkout/page.tsx").default,
      topNav: require("../app/components/TopNav.tsx").default,
      userNav: require("../app/components/UserNav.tsx").default,
    };
  } finally {
    Module._load = original;
  }
}

test().catch((error) => { console.error(error); process.exitCode = 1; });

async function test() {
  const { workOrders, checkout, topNav, userNav } = readComponents();
  currentPermissions = new Set([Permission.VIEW_CHECKOUT]);
  for (const nav of [topNav, userNav]) {
    let markup = renderToStaticMarkup(await nav());
    assert.match(markup, /href="\/maintenance\/inventory"[^>]*>Current Inventory/);
    assert(!markup.includes('href="/inventory"'));
    currentPermissions.add(Permission.ADMIN_VIEW_ITEMS);
    markup = renderToStaticMarkup(await nav());
    assert.match(markup, /href="\/inventory"[^>]*>Office Inventory/);
    currentPermissions.delete(Permission.ADMIN_VIEW_ITEMS);
  }

  const viewerCheckout = renderToStaticMarkup(await checkout({ searchParams: Promise.resolve({}) }));
  assert.match(viewerCheckout, /cannot post checkouts or returns/);
  assert.match(viewerCheckout, /href="\/maintenance\/checkout\/history"/);
  assert.match(viewerCheckout, /href="\/maintenance\/inventory"/);
  assert(!viewerCheckout.includes("<form"));

  currentPermissions = new Set([Permission.VIEW_WORK_ORDERS, Permission.UPDATE_OWN_WORK_ORDERS]);
  const executablePath = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/chromium", "/usr/bin/google-chrome", chromium.executablePath(),
  ].find((candidate) => candidate && existsSync(candidate));
  assert(executablePath, "Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH");
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const context = await browser.newContext({ viewport: { width: 768, height: 900 } });
    const page = await context.newPage();
    let fixtureError;
    await context.route("**/*", async (route) => {
      try {
        const url = new URL(route.request().url());
        if (url.pathname === "/favicon.ico") return route.fulfill({ status: 404 });
        assert.equal(route.request().method(), "GET");
        const content = await workOrders({ searchParams: Promise.resolve(Object.fromEntries(url.searchParams)) });
        return await route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width">' + renderToStaticMarkup(content) });
      } catch (error) {
        fixtureError = error;
        return route.fulfill({ status: 500, body: String(error) });
      }
    });
    await page.goto("https://work-orders.test/maintenance/work-orders");
    if (fixtureError) throw fixtureError;
    const history = page.locator("#work-order-history");
    assert.equal(await history.locator("tbody tr").count(), 25);
    assert.match(await history.innerText(), /work-028/);
    assert(!/work-001/.test(await history.innerText()));
    assert(!/foreign-order/.test(await history.innerText()));
    await page.getByRole("link", { name: "Older work orders" }).click();
    if (fixtureError) throw fixtureError;
    assert.match(page.url(), /olderThan=work-004/);
    assert.equal(await history.locator("tbody tr").count(), 3);
    const oldest = history.locator("tbody tr").last();
    assert.match(await oldest.innerText(), /work-001/);
    await oldest.locator("summary").click();
    assert.equal(await oldest.locator('select[name="locationId"]').inputValue(), historicStore.id);
    assert.match(await oldest.locator("option:checked").innerText(), /keep current/);
    assert(await page.locator('a[href="/maintenance/work-orders/work-028"]').count(), "top Photos link remains the newest");
    await page.getByRole("link", { name: "Newest work orders" }).click();
    assert.equal(await history.locator("tbody tr").count(), 25);
    await page.goto("https://work-orders.test/maintenance/work-orders?olderThan=foreign-order");
    if (fixtureError) throw fixtureError;
    assert.equal(await history.locator("tbody tr").count(), 25);
    assert(!/foreign-order/.test(await history.innerText()));
    console.log("PASS actual history UI: earlier records, preserved location, owner isolation, stable photo target and inventory links");
  } finally {
    await browser.close();
  }
}
