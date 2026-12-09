// Exercises the real create UI and action with a fixture database in Chromium.
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS fixture loads TS via tsx. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { build } = require("esbuild");
const Module = require("node:module");
const { chromium } = require("playwright-core");

const locations = [
  { id: "south", name: "South fixture store", locationNumber: "01", defaultHidden: false },
  { id: "north", name: "North fixture store", locationNumber: "65", defaultHidden: true },
];

let rows;
let category;
let created = 0;
let refreshes = 0;
let failTransaction = false;
const tx = {
  notificationReminderList: { async create({ data }) { category = data; created++; return { id: "fixture-category" }; } },
  location: { async findMany() { return locations; } },
  notificationReminderLocation: {
    async createMany({ data }) {
      // Apply the same rule as the insert trigger for default-hidden locations.
      rows = data.map((row) => ({ ...row, hidden: row.hidden || locations.find((loc) => loc.id === row.locationId).defaultHidden }));
    },
    async updateMany({ where, data }) {
      rows = rows.map((row) => where.locationId.in.includes(row.locationId) ? { ...row, ...data } : row);
    },
  },
  auditLog: { async create() { return {}; } },
  user: { async count() { return 1; } },
  notificationReminderRecipient: { async deleteMany() {}, async createMany() {} },
};
function loadAction() {
  const mocked = {
    "next/cache": { revalidatePath() { refreshes++; } },
    "next/navigation": { redirect() { throw Error("Unexpected redirect"); } },
    "@/app/lib/prisma": { prisma: { async $transaction(fn) {
      if (failTransaction) throw Error("Fixture DB unavailable");
      const checkpoint = { rows, category, created };
      try {
        return await fn(tx);
      } catch (error) {
        ({ rows, category, created } = checkpoint);
        throw error;
      }
    } } },
    "@/app/lib/notification-reminder-access": { async requireReminderManager() { return { id: "manager" }; } },
    "@/app/lib/notification-reminders": {},
    "@/app/lib/preventative-maintenance": {},
    "@/app/lib/compliance-history-writer": { ComplianceHistoryInputError: class extends Error {} },
  };
  const original = Module._load;
  Module._load = function (id, ...args) {
    return Object.hasOwn(mocked, id) ? mocked[id] : original.call(this, id, ...args);
  };
  try {
    return require("../app/admin/notification-reminders/actions.ts").createComplianceSectionAction;
  } finally {
    Module._load = original;
  }
}

async function main() {
  const action = loadAction();
  const out = await build({
    stdin: {
      contents: `import { createRoot } from 'react-dom/client';
        import Section from './app/components/compliance/CreateComplianceSection';
        import { RecipientDirectory } from './app/components/compliance/RecipientPicker';
        createRoot(document.getElementById('root')).render(<RecipientDirectory users={[{id:'sam',name:'Sam Fixture',email:'sam@example.test'}]}><Section locations={${JSON.stringify(locations)}} /></RecipientDirectory>);`,
      loader: "tsx", resolveDir: process.cwd(),
    },
    jsx: "automatic", bundle: true, platform: "browser", write: false, outdir: "/tmp", define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{
      name: "fixture-web-action",
      setup(api) {
        api.onResolve({ filter: /^@\/app\/admin\/notification-reminders\/actions$/ }, () => ({ path: "fixture", namespace: "fixture-action" }));
        api.onLoad({ filter: /.*/, namespace: "fixture-action" }, () => ({ contents: `export async function createComplianceSectionAction(form) {
          const res = await fetch('/create', {method:'POST', body: JSON.stringify(Array.from(form.entries()))}); return res.json();
        }` }));
      },
    }],
  });
  const engine = require("@sparticuz/chromium");
  const browser = await chromium.launch({ executablePath: await engine.executablePath(), args: engine.args, headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8_000);
    page.on("pageerror", (error) => console.error("Browser fixture error:", error.message));
    await page.route("https://fixture.test/", (route) => route.fulfill({contentType:"text/html", body:"<main style='margin: 900px 0 1000px'><div id='root'></div></main>"}));
    await page.route("https://fixture.test/create", async (route) => {
      const form = new FormData();
      for (const [key, value] of JSON.parse(route.request().postData())) form.append(key, value);
      const result = await action(form);
      await route.fulfill({ json: result });
    });
    await page.goto("https://fixture.test/");
    await page.addScriptTag({ content: out.outputFiles.find((file) => file.path.endsWith(".js")).text });
    await page.getByText("Add a compliance section", { exact: false }).click();
    const name = page.getByRole("textbox", { name: "Section name" });
    const description = page.getByRole("textbox", { name: "Description" });
    const interval = page.getByRole("spinbutton", { name: "Repeat every (months)" });
    const email = page.getByRole("textbox", { name: "Email-only recipients" });
    await name.fill("Sprinkler checks");
    await description.fill("Keep this note after failures.");
    await interval.fill("6");
    await email.fill("not-an-email");
    await page.getByText("Assigned locations", { exact: false }).click();
    assert.equal(await page.getByRole("checkbox", { name: "01 · South fixture store" }).isChecked(), true);
    await page.getByRole("checkbox", { name: "01 · South fixture store" }).uncheck();
    await page.getByRole("checkbox", { name: "65 · North fixture store" }).check();
    await page.getByRole("searchbox", { name: "Find a location" }).fill("South");
    await page.getByText("Default recipients (optional)", { exact: false }).click();
    await page.getByRole("checkbox", { name: "Sam Fixture", exact: false }).check();
    const button = page.getByRole("button", { name: "Create section", exact: true });
    await button.scrollIntoViewIfNeeded();
    const route = page.url();
    await button.click();
    await page.getByRole("alert").getByText("Enter valid email addresses", { exact: false }).waitFor();
    assert.equal(page.url(), route);
    assert.ok(await page.evaluate(() => scrollY) > 0, "does not jump to the top");
    assert.equal(await name.inputValue(), "Sprinkler checks");
    assert.equal(await description.inputValue(), "Keep this note after failures.");
    assert.equal(await interval.inputValue(), "6");
    assert.equal(await email.inputValue(), "not-an-email");
    assert.equal(await page.getByRole("checkbox", { name: "Sam Fixture", exact: false }).isChecked(), true);
    assert.equal(created, 0);
    assert.equal(refreshes, 0);
    await email.fill("");
    failTransaction = true;
    await button.click();
    await page.getByRole("alert").getByText("could not be saved", { exact: false }).waitFor();
    assert.equal(await name.inputValue(), "Sprinkler checks");
    assert.equal(refreshes, 0);
    failTransaction = false;
    await button.click();
    await page.getByRole("status").getByText("Compliance section created", { exact: false }).waitFor();
    assert.equal(await name.inputValue(), "");
    assert.equal(created, 1);
    assert.ok(refreshes > 0);
    assert.equal(category.includeCategoryRecipients, false);
    assert.deepEqual(rows.map(({ locationId, hidden }) => [locationId, hidden]), [["south", true], ["north", false]]);
    const none = new FormData();
    none.set("name", "No assignments yet");
    none.set("defaultIntervalMonths", "11");
    none.set("assignedLocationsPresent", "1");
    assert.deepEqual(await action(none), { ok: true, sectionId: "fixture-category" });
    assert.deepEqual(rows.map(({ locationId, hidden }) => [locationId, hidden]), [["south", true], ["north", true]]);
    none.append("assignedLocationIds", "inactive-or-fake");
    assert.deepEqual(await action(none), { ok: false, error: "A selected location is no longer active. Review the selected locations and try again." });
    assert.equal(created, 2, "invalid assignment rolls back category creation");
    console.log("Compliance creation retains inputs, selected recipients, locations and scroll on failure; only success clears the form.");
  } finally {
    await browser.close();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
