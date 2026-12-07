/* eslint-disable @typescript-eslint/no-require-imports -- isolated rendering of the real report route. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { mkdirSync, readFileSync } = require("node:fs");
const Module = require("node:module");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { chromium } = require("playwright-core");
const chromiumPackage = require("@sparticuz/chromium");
const { Permission } = require("@prisma/client");
const path = require("node:path");

let mayEdit = true;
const reportRows = [{
  id: "test-flagged", sku: "010200-0494", partNumber: "208586-01", name: "Spray Guide, A",
  manufacturer: "Sample Manufacturer", orderFrom: "Sample Supplier", webUrl: "https://parts.example.test/guide",
  cost: 18, onHandQty: 10, pendingOrderedQty: 0, minQty: 2, reorderIgnored: false,
  openTechRequests: 1, techRequestDetails: "Sample Tech",
  techRequestFlags: [{ id:"fake-request", requestedBy:"Sample Tech", storeName:"Sample Store", requestedAtLabel:"12/04/2026 11:04 AM" }],
}, {
  id: "test-short", sku: "379007", partNumber: "379007", name: "Chopper Block",
  manufacturer: "Sample Manufacturer", orderFrom: "Sample Supplier", webUrl: null,
  cost: 18, onHandQty: 1, pendingOrderedQty: 1, minQty: 4, reorderIgnored: false,
  openTechRequests: 0, techRequestFlags: [],
}];
const mock = {
  "next-auth": { getServerSession: async () => ({ user: { id:"test-admin", name:"Test Admin", role:"ADMIN" } }) },
  "next/navigation": { redirect: (url) => { throw new Error("redirect "+url); }, useSearchParams: () => new URLSearchParams(), usePathname: () => "/admin/reports/needs-ordering", useRouter: () => ({}) },
  "next/link": ({ children, prefetch: _unused, ...props }) => createElement("a", props, children),
  "next/cache": { revalidatePath: () => { throw new Error("No writes in fixture"); } },
  "@/app/lib/auth": { authOptions: {} },
  "@/app/lib/permissions": {
    loadUserPermissions: async () => ({ allowAll:false, permissions:new Set([Permission.ADMIN_VIEW_ITEMS, ...(mayEdit ? [Permission.ADMIN_EDIT_ITEMS] : [])]) }),
    hasAnyPermission: (p, permissions) => permissions.some(x => p.permissions.has(x)),
  },
  "@/app/lib/prisma": { prisma: { $queryRaw: async () => reportRows, item: { count: async () => 0 } } },
};
const load = Module._load;
Module._load = function (id, ...args) { return Object.hasOwn(mock,id) ? mock[id] : load.call(this,id,...args); };
let report;
try { report = require("../app/admin/reports/needs-ordering/page.tsx").default; }
finally { Module._load = load; }

(async () => {
  const source = (file) => readFileSync(file,"utf8");
  const css = source("app/globals.css").replace(/^@import[^;]+;/,"") + source("app/admin/reports/report-screens.module.css").replaceAll(/:global\(([^)]+)\)/g,"$1");
  const markup = {};
  for (const edit of [true,false]) for (const view of ["table","supplier"]) {
    mayEdit = edit;
    markup[edit+"-"+view] = renderToStaticMarkup(await report({ searchParams:Promise.resolve({ view }) }));
  }
  const browser = await chromium.launch({ executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || await chromiumPackage.executablePath(),
    headless:true, args:chromiumPackage.args.filter(x=>!["--single-process","--disable-web-security"].includes(x)) });
  try {
    for (const [width,frame,mode] of [[320,320,"grid"],[390,390,"grid"],[768,768,"grid"],[1440,620,"grid"],[1440,1440,"table-row"]]) {
      for (const theme of ["dark","light"]) for (const view of ["table","supplier"]) {
        const page = await browser.newPage({ viewport:{ width,height:900 } });
        for (const edit of [true,false]) {
          await page.setContent(`<!doctype html><html data-theme="${theme}"><meta name="viewport" content="width=device-width"><style>
          ${css} *{box-sizing:border-box}body{margin:0;font-family:system-ui,sans-serif}
          </style><div class="scope" id="app-main-content" style="max-width:${frame}px;margin:auto">${markup[edit+"-"+view]}</div></html>`);
          if (view === "supplier") await page.locator("details").filter({hasText:"Sample Supplier"}).first().locator("summary").click();
          const table=page.getByRole("table").last();
          const row=table.getByRole("row").filter({hasText:"Spray Guide, A"});
          assert.equal(await row.evaluate(el=>getComputedStyle(el).display),mode);
          assert.equal(await row.locator('[data-ordering-field="On hand"]').textContent(),"10");
          assert.equal(await row.locator('[data-ordering-field="Pending orders"]').textContent(),"0");
          assert.equal(await row.locator('[data-ordering-field="Short by"]').textContent(),"0");
          assert.match(await row.locator('[data-ordering-field="Status"]').textContent(),/Tech Requested/);
          assert(await row.getByRole("link",{name:"AI Lookup"}).isVisible());
          assert(await row.getByRole("link",{name:"Open",exact:true}).isVisible());
          assert.equal(await row.getByRole("button",{name:"Ignore",exact:true}).count(),edit ? 1 : 0);
          assert.equal(await row.getByRole("button",{name:/^Dismiss flag from Sample Tech/i}).count(),edit ? 1 : 0);
          assert(await row.getByRole("link",{name:"AI Lookup"}).evaluate(el=>getComputedStyle(el).whiteSpace==="nowrap" && el.getBoundingClientRect().width >= 75 && el.getBoundingClientRect().height>=44));
          if (mode === "grid") {
            const wrap=table.locator("..");
            assert(await wrap.evaluate(el=>el.scrollWidth <= el.clientWidth+1));
            assert(await row.locator('[data-ordering-field="Pending orders"]').evaluate(el=>getComputedStyle(el,"::before").content.includes("Pending orders")));
          }
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
          await page.emulateMedia({media:"print"});
          assert.equal(await row.evaluate(el=>getComputedStyle(el).display),"table-row");
          await page.emulateMedia({media:"screen"});
          if (process.env.NEEDS_ORDERING_PREVIEW_DIR && edit && width===390 && theme==="dark" && view==="table") {
            mkdirSync(process.env.NEEDS_ORDERING_PREVIEW_DIR,{recursive:true});
            await row.screenshot({path:path.join(process.env.NEEDS_ORDERING_PREVIEW_DIR,"Success-Plus-Needs-Ordering-Mobile.png")});
          }
        }
        await page.close();
      }
      console.log(`PASS Needs Ordering at ${width}px viewport / ${frame}px workspace: list, supplier, light, dark, edit, view-only, print`);
    }
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode = 1; });
