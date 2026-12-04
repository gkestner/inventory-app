// Exercise real interactive navigation and sidebar components with synthetic page shells.
/* eslint-disable @typescript-eslint/no-require-imports -- The test harness runs directly in Node. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { build } = require("esbuild");
const { chromium } = require("playwright-core");

const site = "https://layout-fixture.local";
const css = fs.readFileSync("app/globals.css", "utf8").replace('@import "tailwindcss";', "");
const fixture = `
import React from "react";
import { createRoot } from "react-dom/client";
import SiteNavigation from "./app/components/SiteNavigation";
import ResponsiveSidebar from "./app/components/ResponsiveSidebar";
const admin = window.location.pathname.startsWith("/admin");
const path = admin ? "/admin/items" : "/maintenance/inventory";
const disclosures = (
  <>
    <details className="site-nav-group">
      <summary className="site-nav-trigger">Operations</summary>
      <div className="site-nav-menu">
        <a className="site-nav-item" href="/example/receipts">Receipts</a>
        <a className="site-nav-item" href="/example/long">A longer maintenance instructions label</a>
      </div>
    </details>
    <details className="site-nav-group">
      <summary className="site-nav-trigger">Reports</summary>
      <div className="site-nav-menu">
        <a className="site-nav-item" href={path}>Current report</a>
      </div>
    </details>
  </>
);
createRoot(document.getElementById("fixture")).render(
  <>
    <a className="app-skip-link" href="#app-main-content">Skip to page content</a>
    <SiteNavigation label={admin ? "Office navigation" : "Main navigation"}
      variant={admin ? "admin" : "default"}
      brand={<a href="/" className="site-brand">Success Plus</a>}
      primary={<a className="site-link" href={path}>Current inventory</a>}>
      <div className="site-nav-links">{disclosures}</div>
      <a className="site-link" href="/settings">Settings</a>
    </SiteNavigation>
    <div id="app-main-content" className="app-content-shell" tabIndex={-1}>
      {admin ? <ResponsiveSidebar><a href="/admin/items">Pinned inventory</a></ResponsiveSidebar> : null}
      <main>
        <h1>{admin ? "Inventory administration" : "Current inventory"}</h1>
        <form><input aria-label="Find parts" /><button type="submit">Search inventory</button></form>
        <div className="app-table-scroll" tabIndex={0} aria-label="Scrollable inventory">
          <table><thead><tr>{Array.from({ length: 6 }, (_, i) => <th key={i}>Column {i + 1}</th>)}</tr></thead>
            <tbody><tr>{Array.from({ length: 6 }, (_, i) => <td key={i}>Part {i + 1}</td>)}</tr></tbody>
          </table>
        </div>
      </main>
    </div>
    <div className="app-version-badge">Fixture build</div>
  </>
);
`;

async function main() {
  const bundle = await build({
    stdin: { contents: fixture, loader: "tsx", resolveDir: process.cwd() },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    plugins: [{ name: "fixture-router", setup(bundler) {
      bundler.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "fixture-router", namespace: "fixture" }));
      bundler.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
        contents: "export function usePathname() { return window.location.pathname; }",
      }));
    } }],
  });
  const candidate = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/tmp/chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"].find((file) => file && fs.existsSync(file));
  const executablePath = candidate || await require("@sparticuz/chromium").executablePath();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    for (const width of [320, 390, 768, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: 920 }, hasTouch: width < 1100 });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await context.route(site + "/**", (route) => {
        if (route.request().url().endsWith("/fixture.js")) return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
        return route.fulfill({ contentType: "text/html", body: `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}${css}</style><body class="app-body"><div id="fixture"></div><script src="/fixture.js"></script></body>` });
      });
      await page.goto(site + (width === 768 || width === 1440 ? "/admin/items" : "/maintenance/inventory"));
      await page.locator('.site-nav-shell[data-enhanced="true"]').waitFor();
      assert.equal(await page.getByRole("link", { name: "Current inventory", exact: true }).getAttribute("aria-current"), "page");
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement.textContent), "Skip to page content");
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => document.activeElement.id), "app-main-content");
      assert.equal(await page.locator(".app-version-badge").evaluate((element) => getComputedStyle(element).position), "static");
      const toggle = page.getByRole("button", { name: "More pages" });
      const operations = page.getByText("Operations", { exact: true });
      if (width < 1100) {
        assert.equal(await operations.isVisible(), false);
        assert.ok((await toggle.boundingBox()).height >= 44);
        await toggle.click();
      } else {
        assert.equal(await toggle.isVisible(), false);
      }
      await operations.focus();
      await page.keyboard.press("Enter");
      assert.ok(await page.getByRole("link", { name: "Receipts" }).isVisible());
      await page.getByRole("link", { name: "Receipts" }).focus();
      assert.equal(await page.getByRole("link", { name: "Receipts" }).evaluate((element) => getComputedStyle(element).outlineStyle), "solid");
      await page.keyboard.press("Escape");
      assert.equal(await page.getByRole("link", { name: "Receipts" }).isVisible(), false);
      assert.equal(await page.evaluate(() => document.activeElement.textContent), "Operations");
      if (width < 1100) {
        await page.keyboard.press("Escape");
        assert.equal(await toggle.getAttribute("aria-expanded"), "false");
        assert.equal(await page.evaluate(() => document.activeElement.textContent), "More pages");
      }
      if (width === 768) {
        const sidebar = page.getByRole("link", { name: "Pinned inventory" });
        assert.equal(await sidebar.isVisible(), false);
        await page.getByRole("button", { name: "Show pinned pages" }).click();
        assert.ok(await sidebar.isVisible());
        await sidebar.focus();
        await page.keyboard.press("Escape");
        assert.equal(await sidebar.isVisible(), false);
      }
      if (width === 1440) {
        assert.ok(await page.getByRole("link", { name: "Pinned inventory" }).isVisible());
      }
      if (width <= 760) {
        assert.ok((await page.getByRole("textbox", { name: "Find parts" }).boundingBox()).height >= 44);
        assert.equal(await page.getByRole("textbox", { name: "Find parts" }).evaluate((element) => getComputedStyle(element).fontSize), "16px");
        assert.equal(await page.locator(".app-table-scroll").evaluate((element) => element.scrollWidth > element.clientWidth), true);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      console.log(`PASS ${width}px: navigation, keyboard focus, visible controls and no document overflow`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
