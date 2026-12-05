// Fixture browser test for real Office work order pages, with no database or write access.
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS fixture bootstraps tsx. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const Module = require("node:module");
const { createElement: el, isValidElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { build } = require("esbuild");
const { chromium } = require("playwright-core");

const date = new Date("2026-12-04T13:00:00Z");
const person = { id: "fixture-tech", name: "Sample Maintenance Technician", email: "fixture@example.test" };
const store = { id: "fixture-store", name: "Demo Store South Main Street" };
const order = {
  id: "fixture-order-00000000001234", status: "SUBMITTED", workOrderNumber: "WO-2026-0042",
  locationId: store.id, location: store, startTime: date, endTime: date,
  createdAt: date, updatedAt: date, notes: "Fixture note: scheduled a safety inspection and arranged a follow-up.",
  createdByUserId: person.id, createdByUser: person, updatedByUser: person, updatedByUserId: person.id,
  startingMileage: 100, endingMileage: 130, equipmentAreas: [],
};
let admin = true;
let purgeTarget = null;
const db = {
  $transaction: async (run) => run({
    workOrderEquipmentArea: { deleteMany: async () => {} },
    workOrder: { delete: async ({ where }) => { purgeTarget = where.id; } },
  }),
  user: { findUnique: async () => person, findMany: async () => [person] },
  location: { findMany: async () => [store] },
  workOrder: { findMany: async () => [order, { ...order, id: "fixture-final", workOrderNumber: "WO-2026-0041", status: "FINALIZED" }], findUnique: async () => order },
  workOrderPing: { findMany: async () => [{ id: "fixture-ping", event: "STARTED", createdAt: date, location: store, actorUser: person, note: "Fixture ping note", workOrderId: order.id }] },
  pmSchedule: { findMany: async () => [{ id: "fixture-schedule", title: "Demo schedule", location: store, defaultUser: person, intervalDays: 30, nextDueAt: date, lastGeneratedAt: null, active: true }] },
  auditLog: { findMany: async () => [{ id: "fixture-audit", createdAt: date, module: "work-orders", action: "inspection-logged", entityType: "WorkOrder", entityId: order.id, actorUser: person, message: "Demo audit message" }] },
  workOrderAttachment: { findMany: async () => [{ id: "fixture-file", fileName: "demo-maintenance-photo.jpg", url: "/fixture-image", contentType: "image/jpeg", byteSize: 12345, createdAt: date, addedByUser: person }] },
};

function load() {
  const original = Module._load;
  const styles = new Proxy({}, { get: (_, p) => p === "__esModule" ? false : p });
  const mock = {
    "next/link": ({ children, ...props }) => { delete props.prefetch; return el("a", props, children); },
    "next/navigation": { redirect: (link) => { throw Error("redirect:" + link); }, notFound: () => { throw Error("not-found"); } },
    "next/cache": { revalidatePath: () => {} },
    "next-auth": { getServerSession: async () => ({ user: person }) },
    "@/app/lib/auth": { authOptions: {} },
    "@/app/lib/admin-access": { canAccessAdmin: async () => admin },
    "@/app/lib/permissions": { loadUserPermissions: async () => ({ allowAll: admin }), hasAnyPermission: () => false },
    "@/app/lib/prisma": { prisma: db },
    "@/app/lib/workflow-foundations": { getCompatDb: () => db, getGcsConfig: () => ({ basePath: "fixture", bucket: "" }) },
    "@/app/lib/work-order-equipment": {
      listWorkOrderEquipmentCategories: async () => [],
      listChecklistItems: async () => [],
      listChecklistSelectionsForWorkOrders: async () => [],
      groupChecklistItemsByArea: () => ({}),
      buildChecklistItemIdSet: () => new Set(),
      formatWorkOrderEquipmentAreaLabelWithLegacy: (area) => area,
      formatChecklistSelectionSummary: () => "",
      formatWorkOrderEquipmentAreaLabel: (area) => area,
    },
    "@/app/components/WorkOrderEquipmentSelector": () => null,
    "@/app/components/WorkOrderNotes": () => el("textarea", { defaultValue: order.notes }),
    "./AttachmentUploader": () => null,
    "./PingAutoRefresh": () => null,
    "./WorkOrderSelectionWiring": () => el("div", { id: "selection-controller" }),
    "./office-records.module.css": styles,
    "../office-records.module.css": styles,
    "../work-orders/office-records.module.css": styles,
  };
  Module._load = function (name, ...args) { return Object.hasOwn(mock, name) ? mock[name] : original.call(this, name, ...args); };
  try {
    return {
      "/admin/work-orders": require("./page.tsx").default,
      ["/admin/work-orders/" + order.id]: require("./[id]/page.tsx").default,
      "/admin/work-orders/schedules": require("./schedules/page.tsx").default,
      "/admin/audit": require("../audit/page.tsx").default,
    };
  } finally { Module._load = original; }
}

function findElement(node, test) {
  if (Array.isArray(node)) return node.map((child) => findElement(child, test)).find(Boolean);
  if (!isValidElement(node)) return undefined;
  return test(node) ? node : findElement(node.props.children, test);
}

(async () => {
  const routes = load();
  admin = false;
  await assert.rejects(routes["/admin/work-orders"]({}), { message: "redirect:/" });
  await assert.rejects(routes["/admin/audit"]({}), { message: "redirect:/" });
  admin = true;
  const route = await routes["/admin/work-orders"]({});
  const purge = findElement(route, (node) => node.type === "button" && node.props.children === "Purge").props.formAction;
  await assert.rejects(purge(new FormData()), /Type "DELETE"/);
  const forged = new FormData();
  forged.set("id", "different-order");
  forged.set("confirm_" + order.id, "DELETE");
  admin = false;
  await assert.rejects(purge(forged), { message: "redirect:/" });
  assert.equal(purgeTarget, null);
  admin = true;
  await assert.rejects(purge(forged), { message: "redirect:/admin/work-orders" });
  assert.equal(purgeTarget, order.id, "the signed-in row action must use its bound order, not a forged ID");

  const js = (await build({
    stdin: { resolveDir: process.cwd(), loader: "jsx", contents: `
      import { createElement } from "react";
      import { createRoot } from "react-dom/client";
      import Wiring from "./app/admin/work-orders/WorkOrderSelectionWiring";
      const host = document.querySelector("#selection-controller");
      if (host) createRoot(host).render(createElement(Wiring, {formId: "work-order-selection-form", toggleId: "toggle-work-order-selection", countId: "selected-work-order-count"}));
    ` },
    bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
  })).outputFiles[0].text;
  const css = readFileSync("app/globals.css", "utf8").replace(/^@import[^;]+;/m, "") +
    readFileSync("app/admin/work-orders/office-records.module.css", "utf8") +
    "\n:root{--font-sora-sans:system-ui} *{box-sizing:border-box} body{margin:0}";
  const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/usr/bin/chromium", chromium.executablePath()].find((p) => p && existsSync(p));
  assert(executablePath, "Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH");
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    for (const [width, theme] of [[390, "light"], [768, "dark"], [1280, "light"], [1920, "dark"]]) {
      const ctx = await browser.newContext({ viewport: { width, height: 1000 } });
      try {
        const tab = await ctx.newPage();
        tab.setDefaultTimeout(4500);
        await tab.route("**/*", async (r) => {
          const url = new URL(r.request().url());
          if (!routes[url.pathname]) return r.fulfill({ status: 404 });
          assert.equal(r.request().method(), "GET", "fixture never submits mutations");
          try {
            const page = await routes[url.pathname]({ searchParams: Promise.resolve(Object.fromEntries(url.searchParams)), params: Promise.resolve({ id: order.id }) });
            return r.fulfill({ contentType: "text/html; charset=utf-8", body: '<!doctype html><html data-theme="' + theme +
              '"><meta name="viewport" content="width=device-width"><style>' + css +
              '</style><body class="app-body"><div class="app-content-shell">' + renderToStaticMarkup(page) +
              '</div><script>' + js + '</script></body></html>' });
          } catch (error) { return r.fulfill({ status: 500, body: String(error.stack || error) }); }
        });
        const navigate = (path) => tab.goto("https://success-plus.test" + path);
        const fits = () => tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
        await navigate("/admin/work-orders");
        const list = tab.getByRole("list", { name: "Work orders", exact: true });
        assert.equal(await list.getByRole("listitem").count(), 2, await tab.locator("body").innerText());
        assert(await fits());
        const first = list.getByRole("listitem").first();
        assert(await first.getByText("PENDING", { exact: true }).isVisible());
        assert(await first.getByRole("link", { name: "Edit / View", exact: true }).isVisible());
        if (process.env.OFFICE_RECORDS_FIXTURE_SCREENSHOT && width === 390) {
          await list.screenshot({ path: process.env.OFFICE_RECORDS_FIXTURE_SCREENSHOT });
        }
        const print = await first.getByRole("link", { name: "Print", exact: true }).getAttribute("href");
        assert.equal(print, "/admin/work-orders/print?ids=" + order.id);
        await tab.getByRole("button", { name: "Select all", exact: true }).click();
        await tab.getByText("2 selected", { exact: true }).waitFor();
        assert(await first.getByRole("checkbox").isChecked());
        await first.getByText("Details and notes", { exact: true }).click();
        assert(await first.getByText(order.notes).isVisible());
        assert(await first.getByRole("button", { name: "Purge", exact: true }).isVisible());
        await tab.getByText(/Location Pings \(Admin Only\)/).click();
        assert(await tab.getByRole("region", { name: "Location pings" }).getByText("Fixture ping note").isVisible());
        assert(await fits());

        await navigate("/admin/work-orders/" + order.id);
        await tab.getByRole("heading", { name: "Work Order", exact: true }).waitFor();
        assert(await tab.getByText("demo-maintenance-photo.jpg", { exact: true }).isVisible());
        assert(await fits());

        await navigate("/admin/work-orders/schedules");
        assert(await tab.getByRole("heading", { name: "Demo schedule" }).isVisible());
        assert(await tab.getByRole("button", { name: "Generate Due Now", exact: true }).isVisible());
        assert(await fits());

        await navigate("/admin/audit");
        assert(await tab.getByRole("heading", { name: "inspection-logged" }).isVisible());
        assert(await tab.getByText("Demo audit message").isVisible());
        assert(await fits());
        console.log("PASS list, bulk selection, detail attachments, schedules and audit at " + width + "px " + theme);
      } finally { await ctx.close(); }
    }
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
