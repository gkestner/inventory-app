/* eslint-disable @typescript-eslint/no-require-imports -- isolated browser fixture with real queue and selection controls. */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { build } = require("esbuild");
const { chromium } = require("playwright-core");
const { URL } = require("node:url");

(async () => {
  const bundle = (await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import Queue from "./app/components/inventory-queue/InventoryQueueTabs";
      import SelectionButtons from "./app/admin/inventory-alerts/SelectionButtons";
      import { queueRememberedFilters } from "./app/components/inventory-queue/queue-filters";
      const path = location.pathname;
      const query = Object.fromEntries(new URLSearchParams(location.search));
      const current = path.endsWith("receiving") ? "arrived" : path.endsWith("alerts") ? "alerts" : "ordering";
      const scope = sessionStorage.getItem("fixture-user") || "fixture-one";
      createRoot(document.getElementById("root")).render(<main>
        <Queue current={current} scope={scope} currentFilters={queueRememberedFilters(current,query)} search={query.q}/>
        {current==="arrived" && <a href="/admin/inventory-receiving?showCompleted=1&q=oven%2C+369">Include completed</a>}
        {current==="alerts" && <>
          <form id="bulkResolveAlertsForm"><label>Resolve note<input name="note" /></label></form>
          <SelectionButtons/>
          <label><input type="checkbox" name="alertIds" form="bulkResolveAlertsForm" value="a"/>Spray Guide</label>
          <label><input type="checkbox" name="alertIds" form="bulkResolveAlertsForm" value="b"/>Door Gasket</label>
          <label><input type="checkbox" name="alertIds" form="bulkResolveAlertsForm" value="c" disabled/>Already resolved</label>
        </>}
      </main>);
    ` },
    bundle: true, write: false, jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{ name: "fixture-navigation", setup(plugin) {
      plugin.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "fixture" }));
      plugin.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
        loader: "jsx", resolveDir: process.cwd(),
        contents: 'import {createElement} from "react"; export default function Link({prefetch:_prefetch,children,...props}){return createElement("a",props,children)}',
      }));
    } }],
  })).outputFiles[0].text;
  const css = readFileSync("app/globals.css", "utf8").replace(/^@import[^;]+;\s*/, "");
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/tmp/chromium", headless: true });
  try {
    for (const [width, theme] of [[320, "dark"], [1280, "light"]]) {
      const tab = await browser.newPage({ viewport: { width, height: 800 } });
      await tab.route("https://inventory-queue.test/**", async route => {
        assert.equal(route.request().method(), "GET");
        if (new URL(route.request().url()).pathname === "/fixture.js") return route.fulfill({ contentType: "text/javascript", body: bundle });
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: '<!doctype html><html data-theme="' + theme + '"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>' + css + '</style><div id="root"></div><script src="/fixture.js"></script>' });
      });
      const host = "https://inventory-queue.test";
      await tab.goto(host + "/admin/reports/needs-ordering?view=supplier&q=oven%2C+369");
      const nav = tab.getByRole("navigation", { name: "Inventory queue" });
      assert.equal(await nav.locator('[aria-current="page"]').innerText(), "Needs Ordering");
      await nav.getByRole("link", { name: "Arrived" }).click();
      assert.equal(new URL(tab.url()).searchParams.get("q"), "oven, 369");
      await tab.getByRole("link", { name: "Include completed" }).click();
      await nav.getByRole("link", { name: "Alerts" }).click();
      const arrived = nav.getByRole("link", { name: "Arrived" });
      await tab.waitForFunction(() => document.querySelector('nav[aria-label="Inventory queue"] a[href*="showCompleted=1"]'));
      assert.match(await arrived.getAttribute("href"), /showCompleted=1.*q=oven%2C\+369/);
      assert.match(await nav.getByRole("link", { name: "Needs Ordering" }).getAttribute("href"), /view=supplier/);
      assert.equal(await nav.locator('[aria-current="page"]').innerText(), "Alerts");
      assert.equal(await tab.getByRole("status").innerText(), "0 selected on this page");
      await tab.getByRole("checkbox", { name: "Spray Guide" }).check();
      assert.equal(await tab.getByRole("status").innerText(), "1 selected on this page");
      await tab.getByRole("button", { name: "Select all on this page" }).click();
      assert.equal(await tab.getByRole("status").innerText(), "2 selected on this page");
      assert.deepEqual(await tab.locator("form").evaluate(el => new FormData(el).getAll("alertIds")), ["a","b"]);
      await tab.getByRole("button", { name: "Clear selection" }).click();
      assert.equal(await tab.getByRole("status").innerText(), "0 selected on this page");
      assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await tab.evaluate(() => sessionStorage.setItem("fixture-user","fixture-two"));
      await tab.reload();
      assert.doesNotMatch(await arrived.getAttribute("href"), /showCompleted/);
      await tab.emulateMedia({ media: "print" });
      assert.equal(await nav.count(), 0);
      console.log(`PASS ${width}px ${theme} queue tabs, preserved views/user scope, search, selection count, print isolation`);
      await tab.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
