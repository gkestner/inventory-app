// Run the real admin catalog loader and interactive table against a read-only synthetic inventory.
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS fixture registers tsx first. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const { build } = require("esbuild");
const { chromium } = require("playwright-core");

const site = "https://admin-catalog.test";
const date = new Date("2026-12-04T00:00:00Z");
const defaults = { active: true, taxable: true, vendor: "SUCCESS_PLUS", category: null, description: null,
  cost: null, price: null, createdAt: date, updatedAt: date, onHandQty: 2, usedQty: 0, orderedQty: 0, minQty: 0 };
const catalog = [
  { id: "one", sku: "111", name: "Element for Oven", partNumber: "X369800" },
  { id: "two", sku: "Z369X", name: "Drive Belt" },
  { id: "three", sku: "333", name: "Igniter", category: "Oven", partNumber: "P369" },
  { id: "four", sku: "444", name: "Oven Tray" },
  { id: "archived", sku: "OLD369", name: "Archived Oven", active: false },
  { id: "label", sku: "555", name: "Label Number Match", labelNumber: 369 },
  ...Array.from({ length: 24 }, (_, i) => ({ id: "filler-" + i, sku: "FF" + (i + 100), name: "Filter fixture " + i })),
].map((row) => ({ ...defaults, ...row }));

function whereMatches(row, where) {
  return Object.entries(where ?? {}).every(([key, criterion]) => {
    if (key === "AND") return criterion.every((clause) => whereMatches(row, clause));
    if (key === "OR") return criterion.some((clause) => whereMatches(row, clause));
    if (criterion?.contains !== undefined) {
      return String(row[key] ?? "").toLowerCase().includes(criterion.contains.toLowerCase());
    }
    if (criterion?.in) return criterion.in.includes(row[key]);
    return row[key] === criterion;
  });
}

function loadRoute() {
  const original = Module._load;
  const TableStub = () => null;
  const mock = {
    "next-auth": { getServerSession: async () => ({ user: { email: "fixture@example.test" } }) },
    "@/app/lib/auth": { authOptions: {} },
    "@/app/lib/prisma": { prisma: { item: {
      async findMany({ where, select }) {
        return catalog.filter((row) => whereMatches(row, where))
          .map((row) => Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])));
      },
    } } },
    "@/app/lib/permissions": { loadUserPermissions: async () => ({ allowAll: true }) },
    "@/app/lib/inventory-demand": { getInventoryDemandRecommendations: async ({ itemIds }) => {
      assert(itemIds.length, "Must not load all demand data for an empty result");
      return [];
    } },
    "./ItemsTableClient": TableStub,
  };
  Module._load = function (name, ...args) {
    return Object.hasOwn(mock, name) ? mock[name] : original.call(this, name, ...args);
  };
  let Route;
  try { Route = require("../app/admin/items/page.tsx").default; }
  finally { Module._load = original; }
  function findProps(node) {
    if (Array.isArray(node)) return node.map(findProps).find(Boolean);
    if (!node || typeof node !== "object") return undefined;
    return node.type === TableStub ? node.props : findProps(node.props?.children);
  }
  return async (url) => findProps(await Route({ searchParams: Promise.resolve(Object.fromEntries(url.searchParams)) }));
}

const entry = `
import React from "react";
import { createRoot } from "react-dom/client";
import ItemsTableClient from "./app/admin/items/ItemsTableClient";
const root = createRoot(document.querySelector("#fixture"));
function show(props) { root.render(<ItemsTableClient {...props} />); }
window.fixtureReplace = async (href) => {
  // Finish every request, including ones that were superseded, to exercise the stale-result guard.
  const result = await fetch("/catalog-data" + new URL(href, location.href).search);
  const props = await result.json();
  history.replaceState(null, "", href);
  show(props);
};
fetch("/catalog-data" + location.search).then((res) => res.json()).then(show);
`;

async function main() {
  const readCatalog = loadRoute();
  const bundle = await build({
    stdin: { contents: entry, loader: "tsx", resolveDir: process.cwd() },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    plugins: [{ name: "fixture-router", setup(bundler) {
      bundler.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "fixture-router", namespace: "fixture" }));
      bundler.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
        contents: "const router = { replace: (href) => { void window.fixtureReplace(href); } }; export function useRouter() { return router; }",
      }));
    } }],
  });
  const exe = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/tmp/chromium", "/usr/bin/chromium"]
    .find((p) => p && fs.existsSync(p)) || await require("@sparticuz/chromium").executablePath();
  const browser = await chromium.launch({ executablePath: exe, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    const requests = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route(site + "/**", async (route) => {
      try {
        assert.equal(route.request().method(), "GET");
        const url = new URL(route.request().url());
        if (url.pathname === "/fixture.js") {
          return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
        }
        if (url.pathname === "/catalog-data") {
          requests.push(url);
          const result = await readCatalog(url);
          if (url.searchParams.get("q") === "slow") await new Promise((resolve) => setTimeout(resolve, 1100));
          return route.fulfill({ json: result });
        }
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width"><style>'+fs.readFileSync("app/globals.css","utf8")+'</style><div id="fixture"></div><script src="/fixture.js"></script>' });
      } catch (error) {
        errors.push(String(error));
        return route.fulfill({ status: 500 });
      }
    });
    await page.goto(site + "/admin/items?active=true&sort=name&dir=asc&recommendation=same&perPage=10&page=2");
    const input = page.getByRole("searchbox", { name: "Search the item catalog" });
    const table = page.getByRole("table");
    const count = (value) => page.getByRole("status").getByText(value, { exact: false }).waitFor();
    await count("29 results • page 2");
    const firstRow = page.locator("tr[data-catalog-row]").first();
    await firstRow.getByRole("button", { name: "Details", exact: true }).click();
    await page.locator(".sp-catalog-detail-row").waitFor({ state: "visible" });
    await firstRow.getByRole("button", { name: "Hide details" }).click();
    assert.equal(await page.locator(".sp-catalog-detail-row").count(), 0);
    await page.getByRole("button", { name: "Full table" }).click();
    await table.getByRole("columnheader", { name: "Taxable" }).waitFor();
    await page.getByRole("button", { name: "Compact view" }).click();
    assert.equal(await table.getByRole("columnheader", { name: "Taxable" }).isVisible(), false);
    assert.equal(await table.getByText("Element for Oven", { exact: true }).count(), 0);
    await input.pressSequentially("369", { delay: 25 });
    await count("4 results • page 1");
    assert.equal(requests.filter((url) => url.searchParams.has("q")).length, 1, "Typing should debounce");
    for (const name of ["Element for Oven", "Drive Belt", "Igniter", "Label Number Match"]) {
      await table.getByText(name, { exact: true }).first().waitFor();
    }
    assert.equal(await table.getByText("Archived Oven", { exact: true }).count(), 0);
    for (const [key, value] of Object.entries({ active: "true", sort: "name", dir: "asc", recommendation: "same", perPage: "10", page: "1", q: "369" })) {
      assert.equal(new URL(page.url()).searchParams.get(key), value);
    }
    await input.fill("oven, 369");
    await count("Searching the full catalog");
    assert.equal(await page.locator("table").getByText("Drive Belt", { exact: true }).count(), 0, "Hide stale nonmatching rows immediately");
    assert(await input.evaluate((node) => node === document.activeElement));
    await count("2 results • page 1");
    await page.getByRole("row").filter({ hasText: "Igniter" }).filter({
      has: page.getByRole("button", { name: "Actions", exact: true }),
    }).getByRole("button", { name: "Actions", exact: true }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    assert.equal(await input.isDisabled(), true, "Don't discard an unsaved item edit");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(await input.isEnabled(), true);
    await table.getByText("Igniter", { exact: true }).first().waitFor();
    assert.equal(await table.getByText("Oven Tray", { exact: true }).count(), 0);

    await input.fill("slow");
    await page.waitForRequest((request) => new URL(request.url()).searchParams.get("q") === "slow");
    await input.fill("369");
    await count("4 results • page 1");
    await page.waitForResponse((response) => new URL(response.url()).searchParams.get("q") === "slow");
    await count("4 results • page 1");
    assert.equal(await input.inputValue(), "369");
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await count("29 results • page 1");
    assert.equal(new URL(page.url()).searchParams.has("q"), false);
    await page.setViewportSize({ width: 360, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.getByRole("button", { name: "Actions", exact: true }).first().click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("button", { name: "Save", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await input.fill("does not exist in catalog");
    await count("0 results • page 1");
    await table.getByText("No results.", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    process.stdout.write("Admin catalog live search browser fixture passed\n");
  } finally { await browser.close(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
