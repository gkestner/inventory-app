// Synthetic regression of the actual item search API. No external database.
/* eslint-disable @typescript-eslint/no-require-imports -- Node harness registers tsx first. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const Module = require("node:module");
const { Permission } = require("@prisma/client");
const { buildInventorySearchWhere } = require("../app/lib/inventory-search.ts");
const route = "https://fixture.example.test/api/admin/items/search";

let signedIn = true;
let authorized = true;
let expectedQuery = "";
let calls = 0;
const fakeItem = { id: "fixture-id", sku: "FIXTURE369", labelNumber: 369, name: "Fixture igniter",
  cost: null, price: null, createdAt: new Date("2026-12-01T00:00:00Z"), updatedAt: new Date("2026-12-01T00:00:00Z"),
};

const mocks = {
  "next-auth": { getServerSession: async () => signedIn ? { user: { email: "fixture@example.test" } } : null },
  "@/app/lib/auth": { authOptions: {} },
  "@/app/lib/permissions": {
    loadUserPermissions: async () => ({ allowAll: false }),
    hasAnyPermission: (_perms, entries) => authorized && entries.includes(Permission.ADMIN_VIEW_ITEMS),
  },
  "@/app/lib/prisma": { prisma: { item: {
    count: async ({ where }) => {
      calls++;
      assert.deepEqual(where, buildInventorySearchWhere(expectedQuery, null));
      return 1;
    },
    findMany: async ({ where, skip, take, select }) => {
      calls++;
      assert.deepEqual(where, buildInventorySearchWhere(expectedQuery, null));
      assert.equal(skip, 0);
      assert.equal(take, 25);
      assert.equal(select.labelNumber, true);
      return [fakeItem];
    },
  } } },
};
const original = Module._load;
Module._load = function (name, ...args) {
  return Object.hasOwn(mocks, name) ? mocks[name] : original.call(this, name, ...args);
};
let GET;
try { GET = require("../app/api/admin/items/search/route.ts").GET; }
finally { Module._load = original; }

test("admin item finder uses the shared combined query and returns the numeric label", async () => {
  expectedQuery = "369, igniter";
  const response = await GET(new Request(route + "?" + new URLSearchParams({ q: expectedQuery })));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.items[0].labelNumber, 369);
  assert.equal(result.perPage, 25);
  assert.equal(calls, 2);
});

test("admin finder still refuses access before searching any records", async () => {
  signedIn = false;
  assert.equal((await GET(new Request(route))).status, 401);
  signedIn = true;
  authorized = false;
  assert.equal((await GET(new Request(route))).status, 403);
  assert.equal(calls, 2);
});
