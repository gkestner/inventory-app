/* eslint-disable @typescript-eslint/no-require-imports -- Node browser fixture. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { build } = require("esbuild");
const { chromium } = require("playwright-core");
const { existsSync, readFileSync } = require("node:fs");
const { Permission, Role } = require("@prisma/client");
const admin = { userId: "test-admin", role: Role.ADMIN, permissions: new Set(), allowAll: true };
let perms = admin;
let signedIn = true;
let demo = false;
const prefs = { theme: "dark", adminSidebar: { items: [] } };
const userWhere = [];
const mocks = {
  "next-auth": { getServerSession: async () => signedIn ? { user: { id: perms.userId } } : null },
  "@/app/lib/auth": { authOptions: {} },
  "@/app/lib/permissions": { loadUserPermissions: async () => perms, hasAnyPermission: (p, needs) => p.allowAll || needs.some((id) => p.permissions.has(id)) },
  "@/app/lib/prisma": {
    isDemoModeActiveForRequest: async () => demo,
    prisma: { $executeRaw: async (parts, key, value, userId) => {
      assert.match(parts.join("?"), /jsonb_set\(/);
      userWhere.push(userId);
      prefs[key] = JSON.parse(value);
      return 1;
    } },
  },
};
const oldLoad = Module._load;
Module._load = function (name, ...args) { return Object.hasOwn(mocks, name) ? mocks[name] : oldLoad.call(this, name, ...args); };
const { PUT } = require("../app/api/admin/dashboard-cards/route.ts");
Module._load = oldLoad;
const write = (body) => PUT(new Request("https://dashboard.test/api/admin/dashboard-cards", { method: "PUT", body: JSON.stringify(body) }));
const defaults = [{ type: "metric", id: "pending-invoices" }];

(async () => {
  signedIn = false;
  assert.equal((await write(defaults)).status, 401);
  signedIn = true;
  perms = { ...admin, userId: "test-user", allowAll: false, permissions: new Set([Permission.ADMIN_VIEW_ITEMS]) };
  assert.equal((await write(defaults)).status, 403);
  assert.equal((await write([{ type: "shortcut", href: "/admin/users" }])).status, 403);
  perms = admin;
  assert.equal((await write([{ type: "shortcut", href: "//outside.test" }])).status, 400);
  demo = true;
  assert.equal((await write(defaults)).status, 403);
  demo = false;
  assert.deepEqual(userWhere, []);

  const js = (await build({
    stdin: { resolveDir: process.cwd(), loader: "jsx", contents: `
      import {createElement} from "react";
      import {createRoot} from "react-dom/client";
      import Cards from "./app/admin/components/DashboardCards";
      createRoot(document.querySelector("main")).render(createElement(Cards, window.fixture));
    ` },
    jsx: "automatic", bundle: true, write: false, define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{
      name: "fixture",
      setup(hook) {
        hook.onResolve({ filter: /^(next\/link|next\/navigation)$|admin-home\.module\.css$/ }, ({ path }) => ({ path, namespace: "mock" }));
        hook.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({
          contents: path === "next/link" ? 'import { createElement } from "react"; export default ({ href, children }) => createElement("a", { href }, children);'
            : path === "next/navigation" ? 'export const useRouter = () => ({refresh() { location.reload(); }});'
              : 'export default new Proxy({}, { get: (_, key) => key });',
          resolveDir: process.cwd(),
        }));
      },
    }],
  })).outputFiles[0].text;
  const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "/usr/bin/chromium", chromium.executablePath()].find((path) => path && existsSync(path));
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const tab = await browser.newPage({ viewport: { width: 320, height: 800 } });
    const css = readFileSync("app/globals.css", "utf8") + readFileSync("app/admin/components/admin-home.module.css", "utf8").replace(/:global\(([^()]+)\)/g, "$1");
    await tab.route("https://dashboard.test/**", async (route) => {
      const request = route.request();
      if (request.method() === "PUT") {
        const response = await write(request.postDataJSON());
        return route.fulfill({ status: response.status, contentType: "application/json", body: await response.text() });
      }
      const state = {
        cards: prefs.adminDashboardCards ?? defaults, available: ["pending-invoices", "work-order-review"], canEdit: true,
        shortcuts: [{ title: "Invoices", href: "/admin/invoices" }],
        metrics: {
          "pending-invoices": { title: "Pending Invoices", href: "/admin/invoices/review", stats: [{ label: "Total incl. tax", value: "$126.21" }] },
          "work-order-review": { title: "Work orders to review", href: "/admin/work-orders?status=SUBMITTED", stats: [{ label: "Waiting", value: "2" }] },
        },
      };
      const fixture = JSON.stringify(state).replace(/</g, "\\u003c");
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><meta name="viewport" content="width=device-width"><style>${css}</style><main></main><script>window.fixture=${fixture}</script><script>${js}</script>` });
    });
    await tab.goto("https://dashboard.test/admin");
    await tab.getByText("$126.21", { exact: true }).waitFor();
    assert.equal(await tab.getByRole("link", { name: "Review pending invoices" }).getAttribute("href"), "/admin/invoices/review");
    await tab.getByRole("button", { name: "Customize cards" }).click();
    await tab.getByRole("button", { name: "Add card" }).click();
    await tab.getByLabel("Card type").selectOption("shortcut");
    await tab.getByRole("button", { name: "Add card" }).click();
    await tab.getByLabel("Card type").selectOption("note");
    await tab.getByLabel("Title", { exact: true }).fill("Parts follow-up");
    await tab.getByLabel("Note", { exact: true }).fill("Call supplier.");
    await tab.getByRole("button", { name: "Add card" }).click();
    await tab.getByRole("button", { name: "Move Parts follow-up up" }).click();
    await tab.getByRole("button", { name: "Remove Invoices", exact: true }).click();
    await tab.getByRole("button", { name: "Save cards" }).click();
    await tab.getByText("Call supplier.").waitFor();
    assert.deepEqual(await tab.getByRole("heading", { level: 3 }).allTextContents(), ["Pending Invoices", "Work orders to review", "Parts follow-up"]);
    await tab.reload();
    await tab.getByText("Call supplier.").waitFor();
    assert.equal(prefs.theme, "dark");
    assert.deepEqual(prefs.adminSidebar, { items: [] });
    assert.deepEqual(userWhere, ["test-admin"]);
    assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    console.log("PASS: invoice card, authorization, add/reorder/remove, persistence, mobile width");
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
