// Exercise the production item picker in a browser with isolated sample inventory.
/* eslint-disable @typescript-eslint/no-require-imports -- Node test harness. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { build } = require("esbuild");
const { chromium } = require("playwright-core");

const site = "https://picker-fixture.local";
const entry = `
import React from "react";
import { createRoot } from "react-dom/client";
import ItemPicker from "./app/admin/inventory-orders/ItemPicker";
const items = [
  { id: "igniter-one", labelNumber: 101, sku: "SER369-T", partNumber: "QH-22", name: "Oven igniter", manufacturer: "Fixture heat" },
  { id: "motor-two", labelNumber: 102, sku: "QH675", partNumber: "AX3690", name: "Fan motor" },
  { id: "light-three", labelNumber: 103, sku: "SER-44", partNumber: null, name: "Igniter indicator" },
  { id: "scan-four", labelNumber: 369, sku: "EXACT-SCAN", partNumber: "Z-105", name: "Thermostat" },
];
createRoot(document.getElementById("root")).render(
  <main>
    <h1 tabIndex={-1}>Fixture checkout</h1>
    <form onSubmit={(e) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      document.querySelector("output").textContent = "Saved " + data.get("fixturePart");
    }}>
      <label>Part lookup<ItemPicker name="fixturePart" items={items}
        unselectedQueryName="manualSearch" enableGlobalScannerCapture /></label>
      <button type="submit">Save checkout</button>
    </form>
    <output></output>
  </main>
);
`;

async function main() {
  const bundle = await build({
    stdin: { contents: entry, loader: "tsx", resolveDir: process.cwd() },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
  });
  const candidate = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/tmp/chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"].find((file) => file && fs.existsSync(file));
  const executablePath = candidate || await require("@sparticuz/chromium").executablePath();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    for (const width of [390, 1250]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      const runtimeErrors = [];
      page.on("pageerror", (error) => runtimeErrors.push(error.message));
      await context.route(site + "/**", (route) => {
        if (route.request().url().endsWith("/fixture.js")) return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font:16px sans-serif;--background:white;--foreground:black}</style><div id="root"></div><script src="/fixture.js"></script>' });
      });
      await page.goto(site + "/checkout");
      const lookup = page.locator("[data-item-picker-input='fixturePart']");
      const hidden = page.locator("input[name='fixturePart']");
      await lookup.fill("369");
      await page.getByRole("button", { name: /Oven igniter/ }).waitFor();
      assert.equal(await page.getByRole("button", { name: /Fan motor/ }).count(), 1);
      assert.equal(await page.getByRole("button", { name: /Thermostat/ }).count(), 1);
      assert.equal(await page.getByRole("button", { name: /Igniter indicator/ }).count(), 0);
      assert.equal(await hidden.inputValue(), "");

      await lookup.fill("ITEM# 0369");
      await page.getByRole("button", { name: /Thermostat/ }).waitFor();
      assert.equal(await hidden.inputValue(), "");

      // The second term must also match, even if the number and name live in different fields.
      await lookup.fill("369, igniter");
      await page.getByRole("button", { name: /Oven igniter/ }).waitFor();
      assert.equal(await page.getByRole("button", { name: /Fan motor|Thermostat|Igniter indicator/ }).count(), 0);
      await lookup.press("Enter");
      assert.equal(await hidden.inputValue(), "igniter-one");
      assert.equal(await page.locator("output").innerText(), "");
      await page.getByRole("button", { name: "Save checkout" }).click();
      assert.equal(await page.locator("output").innerText(), "Saved igniter-one");

      await lookup.fill("369, missing");
      await page.getByText("No items match all search terms.").waitFor();
      assert.equal(await hidden.inputValue(), "");
      await lookup.fill("heat, , QH-22");
      await page.getByRole("button", { name: /Oven igniter/ }).waitFor();
      await page.getByRole("button", { name: /Oven igniter/ }).click();
      assert.equal(await hidden.inputValue(), "igniter-one");

      // Scanner keystrokes outside a writable field still select exact part codes.
      // Let the post-selection focus frame finish before simulating a scan.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.getByRole("heading", { name: "Fixture checkout" }).focus();
      await page.keyboard.type("EXACT-SCAN");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.querySelector("input[name=fixturePart]")?.value === "scan-four");
      assert.match(await lookup.inputValue(), /^ITEM# 0369.*Thermostat/);
      assert.deepEqual(runtimeErrors, []);
      console.log(`PASS ${width}px: immediate results, comma AND, no-result state, selection, save and barcode scan`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
