/* eslint-disable @typescript-eslint/no-require-imports -- fixture uses the actual routes with in-memory records. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const Module = require("node:module");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { chromium } = require("playwright-core");
const { Permission, Role } = require("@prisma/client");

const roles = new Set([Permission.VIEW_HOME, Permission.VIEW_COMPANY_VEHICLE_LOG]);
const now = new Date("2026-12-04T21:30:00Z");
const vehicle = { id: "van-1", name: "Maintenance Van North", vinNumber: "EXAMPLE12345123456", active: true };
const mocks = {
  "next-auth": { getServerSession: async () => ({ user: { email: "staff@example.test" } }) },
  "next/navigation": { redirect: (href) => { throw Error("redirect:" + href); } },
  "next/link": ({ children, prefetch: _prefetch, ...props }) => createElement("a", props, children),
  "@/app/lib/auth": { authOptions: {} },
  "@/app/lib/permissions": {
    loadUserPermissions: async () => ({ role: Role.MAINTENANCE, allowAll: false, permissions: roles }),
    hasAnyPermission: (p, list) => list.some((x) => p.permissions.has(x)),
  },
  "@/app/lib/prisma": { prisma: {
    user: { findUnique: async () => ({ id: "fixture-user", name: "Sample User", active: true }) },
    partsCheckoutTicket: { findMany: async ({where}) => {
      assert.deepEqual(where, { createdByUserId: "fixture-user" });
      return [{ id: "check-1", status: "OPEN", storeName: "Sample Store Northeast", quantity: 2, nameSnapshot: "Walk-in cooler hinge assembly", createdAt: now }];
    } },
    companyVehicle: { findMany: async () => [vehicle] },
    vehicleMaintenanceReminder: { findMany: async () => [] },
    companyVehicleServiceLog: { findMany: async ({where}) => {
      assert.deepEqual(where, { performedByUserId: "fixture-user" });
      return [{ id: "svc-1", serviceAt: now, vehicle, serviceType: "Scheduled service", odometer: 106506, description: "Replaced the air filter and confirmed the replacement part number." }];
    } },
  } },
};
const real = Module._load;
Module._load = function (name, ...args) { return Object.hasOwn(mocks, name) ? mocks[name] : real.call(this, name, ...args); };
let employee, vehicleLog;
try {
  employee = require("../app/employee/page.tsx").default;
  vehicleLog = require("../app/maintenance/vehicle-log/page.tsx").default;
} finally { Module._load = real; }

(async () => {
  const css = readFileSync("app/globals.css", "utf8").replace(/^@import[^;]+;/, "");
  const content = {
    "/employee": renderToStaticMarkup(await employee()),
    "/maintenance/vehicle-log": renderToStaticMarkup(await vehicleLog()),
    "/scroll-only": '<div class="sp-scroll-table" role="region" tabindex="0" aria-label="Sample part quantities"><table><thead><tr><th>Item</th><th>Location</th><th>Quantity to check</th><th>Actions</th></tr></thead><tbody><tr><td>PS-12345-5678910</td><td>Sample warehouse and parts counter</td><td><input aria-label="Count" value="2"></td><td><button>Save sample count</button></td></tr></tbody></table></div>',
  };
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/tmp/chromium", headless: true });
  try {
    for (const theme of ["light", "dark"]) for (const [width, frame] of [[390,390],[1280,540],[1440,1440]]) {
      const tab = await browser.newPage({ viewport: { width, height: 950 } });
      await tab.route("https://detail.test/**", async (request) => {
        assert.equal(request.request().method(), "GET");
        const url = new URL(request.request().url());
        const view = content[url.pathname];
        return request.fulfill({ contentType: "text/html; charset=utf-8", body:
          '<!doctype html><html data-theme="'+theme+'"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>'
          + css + '*{box-sizing:border-box}body{margin:0;font-family:system-ui,sans-serif}</style><div style="max-width:'+frame+'px;margin-inline:auto" id="app-main-content">'+view+'</div>' });
      });
      for (const [route, record] of [["/employee","Walk-in cooler hinge assembly"],["/maintenance/vehicle-log","106506"]]) {
        await tab.goto("https://detail.test" + route);
        const table = tab.getByRole("table").first();
        const row = table.locator("tbody tr").first();
        assert.equal(await row.evaluate((el)=>getComputedStyle(el).display), frame < 675 ? "grid" : "table-row");
        assert(await row.getByText(record, { exact: true }).isVisible());
        assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await tab.emulateMedia({ media: "print" });
        assert.equal(await row.evaluate((el)=>getComputedStyle(el).display), "table-row");
        await tab.emulateMedia({ media: "screen" });
      }
      await tab.goto("https://detail.test/scroll-only");
      const area = tab.getByRole("region",{ name:"Sample part quantities" });
      assert.equal(await area.evaluate((el)=>el.scrollWidth > el.clientWidth),frame < 675);
      assert.equal(await area.getByRole("table").evaluate((el)=>getComputedStyle(el).tableLayout),"auto");
      assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await area.focus();
      assert.equal(await area.evaluate((el)=>el === document.activeElement),true);
      const count = area.getByRole("textbox",{name:"Count"});
      await count.fill("9");
      assert.equal(await count.inputValue(),"9");
      await tab.close();
      console.log(`PASS ${theme} ${width}px viewport / ${frame}px detail: owned records, cards, keyboard table access and print isolation`);
    }
  } finally { await browser.close(); }
})().catch((error)=>{console.error(error);process.exitCode=1;});
