// Test the actual maintenance POST handlers against isolated transaction fixtures.
/* eslint-disable @typescript-eslint/no-require-imports -- Register tsx before loading the TypeScript routes. */
require("tsx/cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const start = "https://fixture.example.test/api/maintenance/checkout";
const itemId = "part-test-1";
const store = { id: "store-test-1", name: "Fixture store", active: true, receiptEnabled: true };
const employee = { id: "user-test-1", name: "Fixture user", active: true, locationId: store.id, allowedLocations: [] };

function fixture(onHandQty, usedQty = 0) {
  let item = {
    id: itemId, sku: "FIXTURE", partNumber: "FIXTURE", vendor: "SUCCESS_PLUS",
    name: "Fixture part", manufacturer: "Fixture manufacturer", orderFrom: "Fixture supplier",
    webUrl: "https://fixture.example.test/part", active: true, onHandQty, usedQty, orderedQty: 0, minQty: 1, reorderIgnored: true,
  };
  const versions = [];
  const tickets = [];
  const alerts = [];
  const barriers = new Map();
  let waiting = 0;
  let peakWaiting = 0;
  let failTicket = false;

  const db = {
    user: { async findUnique() { return employee; } },
    location: { async findUnique() { return store; } },
    async $transaction(work, options) {
      assert.deepEqual(options, { isolationLevel: "ReadCommitted" });
      let release;
      let capturedItem;
      const newVersions = [];
      const newTickets = [];
      const newAlerts = [];
      function locked() { assert.ok(capturedItem, "Lock the item before reading stock, versions, or returns."); }
      const tx = {
        async $queryRaw(parts, id) {
          assert.match(parts.join("?"), /FROM "Item" WHERE id = \? FOR UPDATE/);
          assert.equal(id, itemId);
          assert.equal(release, undefined);
          const previous = barriers.get(id);
          barriers.set(id, new Promise((resolve) => { release = resolve; }));
          if (previous) {
            waiting += 1;
            peakWaiting = Math.max(peakWaiting, waiting);
            await previous;
            waiting -= 1;
          }
          capturedItem = { ...item };
        },
        item: {
          async findUnique() { locked(); return { ...capturedItem }; },
          async update({ data }) {
            locked();
            for (const [key, value] of Object.entries(data)) {
              if (key === "reorderIgnored") capturedItem[key] = value;
              else {
                assert.equal(typeof value, "object", "Stock changes must be atomic deltas, not absolute writes.");
                capturedItem[key] += (value.increment ?? 0) - (value.decrement ?? 0);
              }
            }
            return { ...capturedItem };
          },
        },
        location: db.location,
        user: db.user,
        itemVersion: {
          async findFirst() { locked(); return versions.at(-1) ?? null; },
          async create({ data }) { locked(); newVersions.push(data); },
        },
        partsCheckoutTicket: {
          async findUnique({ where }) { locked(); return tickets.find((x) => x.id === where.id) ?? null; },
          async aggregate({ where }) {
            locked();
            return { _sum: { quantity: tickets
              .filter((x) => x.itemId === where.itemId && x.storeId === where.storeId &&
                x.status === where.status && x.note?.includes(where.note.contains))
              .reduce((sum, ticket) => sum + ticket.quantity, 0) } };
          },
          async create({ data }) {
            locked();
            if (failTicket) { failTicket = false; throw new Error("Fixture ticket write failed"); }
            const t = { ...data, id: "ticket-" + (tickets.length + newTickets.length + 1) };
            newTickets.push(t);
            return t;
          },
        },
        inventoryAlert: {
          async createMany({ data }) { locked(); newAlerts.push(...data); },
        },
      };
      try {
        const result = await work(tx);
        item = capturedItem;
        versions.push(...newVersions);
        tickets.push(...newTickets);
        alerts.push(...newAlerts);
        return result;
      } finally {
        release?.();
      }
    },
  };
  return {
    db,
    view() { return { item, versions, tickets, alerts, peakWaiting }; },
    failNextTicket() { failTicket = true; },
    seedTicket(patch) {
      tickets.push({ status: "OPEN", id: "original", itemId, storeId: store.id, quantity: 2, note: null, ...patch });
    },
  };
}

let current;
const originalLoad = Module._load;
const mocks = {
  "next-auth": { getServerSession: async () => ({ user: { ...employee, role: "MAINTENANCE", email: "fixture@example.test" } }) },
  "@/app/lib/auth": { authOptions: {} },
  "@/app/lib/prisma": { prisma: {
    $transaction(...args) { return current.db.$transaction(...args); },
    get user() { return current.db.user; },
    get location() { return current.db.location; },
  } },
  "@/app/lib/permissions": {
    loadUserPermissions: async () => ({ allowAll: false }),
    hasAnyPermission: (_perms, choices) => choices.includes("CREATE_CHECKOUT"),
  },
};
Module._load = function (name, ...args) {
  return Object.hasOwn(mocks, name) ? mocks[name] : originalLoad.call(this, name, ...args);
};
let checkOut, returnPart;
try {
  checkOut = require("../app/api/maintenance/checkout/route.ts").POST;
  returnPart = require("../app/api/maintenance/checkout/return/route.ts").POST;
} finally {
  Module._load = originalLoad;
}

function request(url, fields) {
  const body = new FormData();
  for (const [key, val] of Object.entries(fields)) body.set(key, String(val));
  return new Request(url, { method: "POST", body });
}
function checkout(qty, reorder = false) {
  return checkOut(request(start, {
    itemId, storeId: store.id, createdByUserId: employee.id, quantity: qty,
    ...(reorder ? { needToOrderMore: "on" } : {}),
  }));
}
function returnItem(qty, original = "original") {
  return returnPart(request(start + "/return", {
    returnItemId: itemId, returnStoreId: store.id, returnCreatedByUserId: employee.id,
    returnQuantity: qty, returnOriginalCheckoutIdSelect: original,
  }));
}
function outcome(response) {
  assert.equal(response.status, 303);
  return new URL(response.headers.get("location")).searchParams;
}

test("two maintenance checkout forms count both movements and keep both tickets/snapshots", async () => {
  current = fixture(5);
  const responses = await Promise.all([checkout(2), checkout(4, true)]);
  assert.ok(responses.every((x) => outcome(x).get("ok") === "1"));
  const data = current.view();
  assert.equal(data.peakWaiting, 1);
  assert.equal(data.item.onHandQty, -1);
  assert.equal(data.item.usedQty, 6);
  assert.equal(data.item.reorderIgnored, false);
  assert.equal(data.tickets.length, 2);
  assert.deepEqual(data.versions.map((v) => [v.version, v.onHandQty]), [[1, 5], [2, 3]]);
  for (const row of data.versions) {
    assert.equal(row.manufacturer, data.item.manufacturer);
    assert.equal(row.orderFrom, data.item.orderFrom);
    assert.equal(row.webUrl, data.item.webUrl);
  }
  assert.deepEqual(data.alerts.map((x) => [x.type, x.onHandAfter]), [
    ["NEGATIVE_ON_HAND", -1], ["BELOW_MIN", -1], ["TECH_REQUEST_ORDER", -1],
  ]);
});

test("two concurrent linked return forms cannot return the same unit twice", async () => {
  current = fixture(8, 2);
  current.seedTicket();
  const responses = (await Promise.all([returnItem(2), returnItem(2)])).map(outcome);
  assert.equal(responses.filter((x) => x.get("okReturn") === "1").length, 1);
  assert.equal(responses.filter((x) => x.get("err")?.includes("already been fully returned")).length, 1);
  const data = current.view();
  assert.equal(data.peakWaiting, 1);
  assert.equal(data.item.onHandQty, 10);
  assert.equal(data.item.usedQty, 0);
  assert.equal(data.tickets.length, 2);
  assert.equal(data.versions.length, 1);
});

test("checkout and return share the same lock without losing either movement", async () => {
  current = fixture(8, 2);
  current.seedTicket();
  const [checkedOut, returned] = (await Promise.all([checkout(3), returnItem(2)])).map(outcome);
  assert.equal(checkedOut.get("ok"), "1");
  assert.equal(returned.get("okReturn"), "1");
  const data = current.view();
  assert.equal(data.peakWaiting, 1);
  assert.equal(data.item.onHandQty, 7);
  assert.equal(data.item.usedQty, 3);
  assert.deepEqual(data.versions.map((v) => v.version), [1, 2]);
});

test("a failed ticket write leaves neither an inventory change nor a snapshot", async () => {
  current = fixture(5);
  current.failNextTicket();
  assert.match(outcome(await checkout(2)).get("err"), /Fixture ticket write failed/);
  let data = current.view();
  assert.equal(data.item.onHandQty, 5);
  assert.equal(data.item.usedQty, 0);
  assert.equal(data.versions.length, 0);
  assert.equal(data.tickets.length, 0);
  assert.equal(data.alerts.length, 0);
  assert.equal(outcome(await checkout(2)).get("ok"), "1");
  data = current.view();
  assert.equal(data.item.onHandQty, 3);
  assert.equal(data.versions.length, 1);
});
