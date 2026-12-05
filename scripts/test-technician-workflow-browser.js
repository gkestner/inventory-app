/* eslint-disable @typescript-eslint/no-require-imports -- Isolated fixture imports the real TypeScript route. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { readFileSync } = require("node:fs");
const themeCss = readFileSync("app/globals.css", "utf8").split("@theme inline")[0].replace(/^@import[^;]+;\s*/, "");
const { chromium } = require("playwright-core");
const { renderToStaticMarkup } = require("react-dom/server");
const { Permission } = require("@prisma/client");
const { technicianStartingMileage } = require("../app/maintenance/work-orders/technician-workflow.ts");

const tech = "tech-test";
const date = new Date("2026-12-04T15:00:00Z");
const picker = (id, name) => ({ id, name, active: true, receiptEnabled: true });
const first = picker("one", "Sample Store A");
const next = picker("two", "Sample Store B");
let order = null, carry = null;
let permissions = new Set([Permission.VIEW_WORK_ORDERS, Permission.CREATE_WORK_ORDERS, Permission.SUBMIT_OWN_WORK_ORDERS, Permission.UPDATE_OWN_WORK_ORDERS, Permission.VIEW_INVENTORY, Permission.VIEW_MAINTENANCE_REQUESTS]);
const audit = [], pings = [];
const locations = new Map([[first.id, first], [next.id, next]]);
const makeWorkOrder = (data) => ({ ...data, id: "test-order", location: locations.get(data.locationId), equipmentAreas: [], createdAt: date, updatedAt: date, endTime: null, endingMileage: null });
const tx = {
  user: { update: async ({ data }) => { carry = data.nextWorkOrderStartingMileage; } },
  workOrder: {
    create: async ({ data }) => { order = makeWorkOrder(data); return order; },
    findUnique: async () => order,
    updateMany: async ({ where, data }) => {
      if (!order || Object.entries(where).some(([key, value]) => order[key] !== value)) return { count: 0 };
      order = { ...order, ...data, location: locations.get(data.locationId) ?? order.location };
      return { count: 1 };
    },
    update: async ({ data }) => { order = { ...order, ...data }; return order; },
  },
  auditLog: { create: async ({ data }) => audit.push(data) },
  workOrderEquipmentArea: { createMany: async () => {}, deleteMany: async () => {} },
  workOrderPing: { create: async ({ data }) => pings.push(data) },
};
const db = {
  user: { findUnique: async () => ({ id: tech, active: true, locationId: first.id, location: first, nextWorkOrderStartingMileage: carry, allowedLocations: [{ locationId: next.id, location: next }] }) },
  maintenanceRequest: {
    findMany: async ({ where }) => {
      assert.deepEqual(where.OR, [{ assignedMaintenanceUserId: tech }, { maintenanceAssignees: { some: { userId: tech } } }]);
      assert.equal(where.archivedAt, null);
      return [{ id: where.status, title: where.status === "OPEN" ? "Replace walk-in door gasket" : "Check prep cooler thermostat", location: first, createdAt: date, resolvedAt: date }];
    },
  },
  workOrder: { findFirst: async () => order?.status === "DRAFT" ? order : null, findMany: async () => order ? [order] : [] },
  $transaction: (callback) => callback(tx),
};
class FixtureRedirect extends Error {}
const mocks = {
  "next-auth": { getServerSession: async () => ({ user: { email: "tech@example.test" } }) },
  "next/navigation": { redirect: (path) => { throw new FixtureRedirect(path); }, unstable_rethrow: (error) => { if (error instanceof FixtureRedirect) throw error; } },
  "next/cache": { revalidatePath() {} },
  "@/app/lib/auth": { authOptions: {} },
  "@/app/lib/prisma": { prisma: db },
  "@/app/lib/permissions": { loadUserPermissions: async () => ({ allowAll: false, permissions }), hasAnyPermission: (perms, keys) => keys.some((key) => perms.permissions.has(key)) },
  "@/app/lib/work-order-notes": { saveWorkOrderFormNotes: async (_tx, _id, form) => { order.notes = String(form.get("notes") ?? ""); } },
  "@/app/lib/work-order-equipment": {
    listWorkOrderEquipmentCategories: async () => [
      {key:"OVEN",label:"Oven",sortOrder:1,active:true},
      {key:"WALK_IN",label:"Walk-in",sortOrder:2,active:true},
      {key:"OTHER",label:"Other",sortOrder:3,active:true},
    ], listChecklistItems: async () => [], listChecklistSelectionsForWorkOrders: async () => [],
    groupChecklistItemsByArea: () => ({}), groupChecklistSelectionsByWorkOrder: () => ({}), buildChecklistItemIdSet: () => new Set(),
    parseChecklistItemIds: () => [], parseWorkOrderEquipmentAreas: () => [], syncWorkOrderChecklistSelections: async () => {},
    formatChecklistSelectionSummary: () => "", formatWorkOrderEquipmentAreaLabelWithLegacy: () => "", isLegacyWorkOrderEquipmentArea: () => false,
  },
};
const original = Module._load;
Module._load = function(name, ...args) { return Object.hasOwn(mocks, name) ? mocks[name] : original.call(this, name, ...args); };
let routePage;
try { routePage = require("../app/maintenance/work-orders/page.tsx").default; } finally { Module._load = original; }
function find(tree, pred) {
  if (Array.isArray(tree)) return tree.map((x) => find(x, pred)).find(Boolean);
  if (!tree || typeof tree !== "object") return undefined;
  return pred(tree) ? tree : find(tree.props?.children, pred);
}
const primary = (view) => find(view, (x) => x.type === "section" && x.props.id === "current-work-order");
const action = (view) => find(primary(view), (x) => x.type === "form" && x.props.action)?.props.action;
const endDay = (view) => find(primary(view), (x) => x.type === "button" && x.props.formAction)?.props.formAction;
const switchAction = (view) => find(primary(view), (x) => x.type?.name === "TechnicianStoreSwitch")?.props.action;
const form = (entries) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, String(v));
  return f;
};
const redirected = (callback, path) => assert.rejects(callback, (error) => error instanceof FixtureRedirect && (typeof path === "string" ? error.message === path : path.test(error.message)));

(async () => {
  assert.equal(technicianStartingMileage("1.5", null), null);
  assert.equal(technicianStartingMileage("-8", null), null);
  assert.equal(technicianStartingMileage("2147483648", null), null);
  assert.equal(technicianStartingMileage("666", 0), 0);
  assert.equal(technicianStartingMileage("123", -999), 123);
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/tmp/chromium", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 350, height: 900 } });
    await page.route("https://tech-fixture.test/**", async (request) => request.fulfill({
      contentType: "text/html", body: '<!doctype html><html data-theme="light"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>' + themeCss + 'body{margin:0;background:var(--background);color:var(--foreground)}</style>' + renderToStaticMarkup(await routePage({ searchParams: Promise.resolve(Object.fromEntries(new URL(request.request().url()).searchParams)) })) + '</html>',
    }));
    const reload = () => page.goto("https://tech-fixture.test/work-orders");
    await reload();
    const startForm = page.locator("#current-work-order");
    assert.equal(await startForm.locator('[name=locationId]').inputValue(), "");
    assert(await startForm.locator('[name=startingMileage]').evaluate((el) => el.required && !el.readOnly));
    assert.equal(await startForm.getByText("Next step", { exact: true }).count(), 1);
    assert.equal(await startForm.getByRole("heading", { name: "Start Day", exact: true }).count(), 1);
    assert.equal(await startForm.locator("dd").getByText(first.name, { exact: true }).count(), 1);
    assert.equal(await page.getByRole("link", { name: "Current Inventory (read only)" }).count(), 1);
    assert.equal(await page.getByRole("link", { name: /checkout|return/i }).count(), 0);
    assert.equal(await page.getByText("Replace walk-in door gasket").count(), 1);
    assert.equal(await page.getByText("Check prep cooler thermostat").count(), 1);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const equipmentAreas = startForm.locator(".tech-optional-equipment");
    assert.equal(await equipmentAreas.getByRole("checkbox").count(), 0);
    await equipmentAreas.locator("summary").focus();
    await equipmentAreas.locator("summary").press("Enter");
    assert.equal(await equipmentAreas.getByRole("checkbox").count(), 3);
    await equipmentAreas.getByRole("checkbox", { name: "Oven" }).check();
    await equipmentAreas.locator("summary").click();
    await equipmentAreas.locator("summary").click();
    assert.equal(await equipmentAreas.getByRole("checkbox", { name: "Oven" }).isChecked(), true);
    await equipmentAreas.locator("summary").click();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.SCREEN_PREVIEW_DIR) {
      await page.setViewportSize({ width: 1060, height: 775 });
      await page.addStyleTag({ content: "body{font-family:system-ui,sans-serif}" });
      for (const theme of ["light", "dark"]) {
        await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, theme);
        await page.screenshot({ path: process.env.SCREEN_PREVIEW_DIR + "/Success_Plus_Streamlined_Maintenance_" + theme + ".png" });
      }
      await page.setViewportSize({ width: 350, height: 900 });
      await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    }
    const getPrimaryColors = () => startForm.getByRole("button", { name: "Start Day", exact: true }).evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor]);
    const light = await getPrimaryColors();
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    const dark = await getPrimaryColors();
    assert.deepEqual(light, ["rgb(255, 255, 255)", "rgb(23, 59, 98)"]);
    assert.deepEqual(dark, ["rgb(11, 27, 44)", "rgb(141, 189, 240)"]);

    let view = await routePage({});
    await redirected(() => action(view)(form({ locationId: "one" })), /valid%20starting/);
    await redirected(() => action(view)(form({ startingMileage: 100 })), /destination%20store/);
    assert.equal(order, null);
    await redirected(() => action(view)(form({ locationId: "one", startingMileage: 100, notes: "Retain this note" })), "/work-orders");
    assert.equal(order.startingMileage, 100);
    await reload();
    assert.equal(await startForm.getByRole("heading", { name: "Resume Current Job", exact: true }).count(), 1);
    assert.equal(await startForm.locator("dd").getByText(first.name, { exact: true }).count(), 1);
    assert.equal(await startForm.getByText("100 mi", { exact: true }).count(), 1);
    const finishShortcut = startForm.getByRole("link", { name: "Finish Current Job", exact: true });
    assert.equal(await finishShortcut.getAttribute("href"), "#work-order-ending-mileage");
    await finishShortcut.click();
    assert.match(page.url(), /#work-order-ending-mileage$/);
    assert.equal(await startForm.getByRole("status").filter({ hasText: "Autosave is on for notes" }).count(), 1);
    const recovery = new URLSearchParams({ err: "Try again.", resumeWorkOrder: order.id, endingMileage: "106" });
    await page.goto("https://tech-fixture.test/work-orders?" + recovery);
    assert.equal(await startForm.locator('[name=endingMileage]').inputValue(), "106");
    assert.equal(await startForm.getByText("Restored from your last attempt.", { exact: false }).count(), 1);
    const originalPermissions = permissions;
    permissions = new Set([Permission.VIEW_WORK_ORDERS]);
    await reload();
    assert.equal(await startForm.getByRole("heading", { name: "Current Job", exact: true }).count(), 1);
    assert.equal(await startForm.getByText("Next step", { exact: true }).count(), 0);
    assert.equal(await startForm.getByRole("link", { name: "Finish Current Job", exact: true }).count(), 0);
    assert.equal(await startForm.getByRole("button", { name: "End Day", exact: true }).count(), 0);
    permissions = originalPermissions;
    await reload();
    await page.getByText("Change Store", { exact: true }).click();
    assert.equal(await startForm.getByRole("option", { name: next.name }).count(), 1);
    assert.equal(await startForm.getByRole("option", { name: first.name }).count(), 0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    view = await routePage({});
    const sw = switchAction(view);
    assert.equal((await sw({}, form({ id: order.id, fromLocationId: "one", locationId: "foreign" }))).error, true);
    assert.equal((await sw({}, form({ id: "foreign", fromLocationId: "one", locationId: "two" }))).error, true);
    const old = { notes: order.notes, startTime: order.startTime, startingMileage: order.startingMileage, pings: pings.length };
    assert.equal((await sw({}, form({ id: order.id, fromLocationId: "one", locationId: "two" }))).error, false);
    assert.equal(order.locationId, "two");
    assert.equal(audit.length, 1);
    assert.deepEqual({ notes: order.notes, startTime: order.startTime, startingMileage: order.startingMileage, pings: pings.length }, old);
    assert.equal((await sw({}, form({ id: order.id, fromLocationId: "one", locationId: "two" }))).error, true);
    await redirected(() => action(view)(form({ id: order.id, endingMileage: 109, notes: order.notes })), "/work-orders");
    assert.equal(pings.at(-1).locationId, "two");
    assert.equal(carry, 109);
    assert.equal((await sw({}, form({ id: order.id, fromLocationId: "two", locationId: "one" }))).error, true);
    await reload();
    assert.equal(await startForm.getByRole("heading", { name: "Start Next Job", exact: true }).count(), 1);
    assert.equal(await startForm.getByRole("button", { name: "Start Next Job", exact: true }).count(), 1);
    assert.equal(await startForm.getByText("109 mi", { exact: true }).count(), 1);
    assert.equal(await startForm.locator('[name=startingMileage]').inputValue(), "109");
    assert(await startForm.locator('[name=startingMileage]').evaluate((el) => el.readOnly && !el.required));
    view = await routePage({});
    await redirected(() => action(view)(form({ locationId: "one", startingMileage: 555 })), "/work-orders");
    assert.equal(order.startingMileage, 109);
    view = await routePage({});
    await redirected(() => endDay(view)(form({ id: order.id, endingMileage: 111 })), "/work-orders");
    assert.equal(carry, null);
    await reload();
    assert(await startForm.locator('[name=startingMileage]').evaluate((el) => el.value === "" && !el.readOnly && el.required));
    permissions = new Set([Permission.VIEW_WORK_ORDERS]);
    await reload();
    assert.equal(await page.getByRole("link", { name: /Current Inventory/ }).count(), 0);
    assert.equal(await startForm.getByText("Next step", { exact: true }).count(), 0);
    assert.equal(await startForm.getByRole("button", { name: "Start Day", exact: true }).count(), 0);
    assert.equal(await page.getByText("Replace walk-in door gasket").count(), 0);
    console.log("PASS technician entry, permissions, assignments, manual first start, automatic carryover, guarded store switch, completion audit and End Day reset");
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
