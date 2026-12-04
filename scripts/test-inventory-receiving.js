// Fixture-only integration of the real receipt action and Receiving Queue page.
/* eslint-disable @typescript-eslint/no-require-imports -- The CommonJS harness registers tsx first. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const Module = require("node:module");
const { isValidElement } = require("react");
const { Permission, Prisma } = require("@prisma/client");
const { loadReceivingQueue, RECEIVING_PAGE_SIZE } = require("../app/lib/inventory-receiving.ts");

const receivingPath = "/admin/inventory-receiving";
const itemId = "fixture-item";
function freshOrder(id = "fixture-1", status = "ARRIVED", quantity = 5) {
  return {
    id, itemId, status, quantity, vendor: "SUCCESS_PLUS", hiddenFromUserLiveBoard: true,
    unitPrice: new Prisma.Decimal("2"), shippingCost: new Prisma.Decimal("5"), taxCost: new Prisma.Decimal("2.50"),
    orderedAt: new Date("2026-01-04T12:00:00Z"), arrivedAt: new Date("2026-01-05T12:00:00Z"),
    addedToInventoryAt: null, supplierName: "Fixture Supplier", supplierPartNumber: "FIX-1",
    forStoreId: "fixture-store", forUserId: "fixture-tech", createdByUserId: "fixture-creator",
    note: "fixture note", item: { id: itemId, sku: "FIX-1", name: "Fixture Part" },
  };
}

let state, chain, permissions, failStatusWrite, failNotification, events, notifications, referer, queue, barrier;
function reset({ orders = [freshOrder()], orderedQty = 15 } = {}) {
  state = {
    stock: { id: itemId, orderedQty, onHandQty: 8 },
    orders,
    users: [{ id: "fixture-watcher", name: "Fixture Watcher", uiPreferences: { notifications: { liveOrderOrderIds: ["fixture-1"] } } }],
  };
  permissions = [Permission.ADMIN_EDIT_ITEMS];
  chain = Promise.resolve();
  events = [];
  notifications = [];
  failStatusWrite = false;
  failNotification = false;
  queue = [];
  barrier = null;
  referer = receivingPath;
}

function synchronizeInitialReads(expected) {
  let release;
  const proceed = new Promise((resolve) => { release = resolve; });
  let seen = 0;
  barrier = async () => {
    if (++seen === expected) release();
    await proceed;
  };
}

async function transaction(work) {
  let release;
  let working;
  let lockedOrder;
  const tx = {
    inventoryOrder: {
      async findUnique({ where, select }) {
        if (Object.keys(select).length === 1 && select.itemId) {
          const routeOrder = state.orders.find((o) => o.id === where.id);
          events.push(["route", where.id, routeOrder?.status]);
          if (barrier) await barrier();
          return routeOrder ? { itemId: routeOrder.itemId } : null;
        }
        assert.equal(lockedOrder, where.id, "must re-read order under locks");
        const order = working.orders.find((o) => o.id === where.id);
        events.push(["reread", where.id, order?.status]);
        return order ?? null;
      },
      async create({ data }) {
        assert.ok(lockedOrder);
        const id = "fixture-split-" + working.orders.length;
        working.orders.push({ ...data, id });
        return { id };
      },
      async updateMany({ where, data }) {
        assert.equal(lockedOrder, where.id);
        assert.equal(where.status, "ARRIVED");
        if (failStatusWrite) return { count: 0 };
        const row = working.orders.find((o) => o.id === where.id && o.status === where.status);
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    item: {
      async findUnique({ where }) {
        assert.ok(lockedOrder);
        return working.stock.id === where.id ? working.stock : null;
      },
      async updateMany({ where, data }) {
        assert.ok(lockedOrder);
        if (working.stock.id !== where.id || working.stock.orderedQty < where.orderedQty.gte) return { count: 0 };
        assert.equal(where.orderedQty.gte, data.orderedQty.decrement);
        working.stock.orderedQty -= data.orderedQty.decrement;
        working.stock.onHandQty += data.onHandQty.increment;
        return { count: 1 };
      },
    },
    user: {
      async findMany() { return working.users; },
      async update({ where, data }) { Object.assign(working.users.find((u) => u.id === where.id), data); },
    },
    async $queryRaw(parts, value) {
      const sql = parts.join("?").replace(/\s+/g, " ").trim();
      assert.match(sql, /FOR NO KEY UPDATE$/);
      if (sql.includes('FROM "Item"')) {
        assert.equal(value, itemId);
        const next = chain;
        chain = new Promise((resolve) => { release = resolve; });
        await next;
        working = {
          stock: { ...state.stock },
          orders: state.orders.map((o) => ({ ...o })),
          users: structuredClone(state.users),
        };
        events.push(["item lock", value]);
        return [{ id: value }];
      }
      assert.ok(sql.includes('FROM "InventoryOrder"'));
      assert.ok(working, "Item lock must precede InventoryOrder");
      const row = working.orders.find((row) => row.id === value);
      events.push(["order lock", value]);
      lockedOrder = value;
      return row ? [{ itemId: row.itemId }] : [];
    },
  };
  try {
    const result = await work(tx);
    if (working) state = working;
    return result;
  } finally {
    release?.();
  }
}

function filteredQueue(where) {
  return queue.filter((row) => row.status === where.status &&
    (!where.forStoreId || row.forStoreId === where.forStoreId) &&
    (!where.forUserId || row.forUserId === where.forUserId));
}

function queryQueue({ where, orderBy, skip, take }) {
  assert.equal(take, RECEIVING_PAGE_SIZE);
  assert.equal(orderBy[1].id, "desc");
  const dateField = where.status === "ARRIVED" ? "arrivedAt" : "addedToInventoryAt";
  assert.deepEqual(orderBy[0], { [dateField]: { sort: "desc", nulls: "last" } });
  return filteredQueue(where).sort((a, b) =>
    Number(b[dateField]) - Number(a[dateField]) || b.id.localeCompare(a.id)
  ).slice(skip, skip + take);
}

const db = {
  $transaction: transaction,
  item: { async findMany() { return []; } },
  user: { async findMany() { return []; } },
  location: { async findMany() { return []; } },
  inventoryOrder: {
    async count({ where }) { return filteredQueue(where).length; },
    async findMany(args) { return queryQueue(args); },
  },
};
const original = Module._load;
const mocks = {
  "next-auth": { getServerSession: async () => ({ user: { id: "fixture-admin" } }) },
  "next/navigation": { redirect(path) {
    throw Object.assign(new Error("fixture redirect"), { digest: "NEXT_REDIRECT;fixture;", path });
  } },
  "next/cache": { revalidatePath(path) { events.push(["revalidate", path]); } },
  "next/headers": { headers: async () => new Headers({ referer: "https://fixture.test" + referer }) },
  "@/app/lib/auth": { authOptions: {} },
  "@/app/lib/prisma": { prisma: db },
  "@/app/lib/permissions": {
    async loadUserPermissions() { return { allowAll: false, permissions: new Set(permissions) }; },
    hasAnyPermission(perms, choices) { return choices.some((choice) => perms.permissions.has(choice)); },
  },
  "@/app/lib/suppliers": {},
  "@/app/lib/workflow-foundations": {
    async createNotificationForUsers(payload) {
      if (failNotification) throw new Error("Fixture notification failure");
      notifications.push(payload);
    },
  },
};

let orderAction, receivingPage;
Module._load = function (name, ...args) {
  return Object.hasOwn(mocks, name) ? mocks[name] : original.call(this, name, ...args);
};
try {
  orderAction = require("../app/admin/inventory-orders/actions.ts").addToInventoryAction;
  receivingPage = require("../app/admin/inventory-receiving/page.tsx").default;
} finally {
  Module._load = original;
}

function form(id, quantity) {
  const data = new FormData();
  data.set("id", id);
  if (quantity !== undefined) data.set("receivedQty", quantity);
  return data;
}

async function redirected(action, id, quantity) {
  try {
    await action(form(id, quantity));
    assert.fail("Expected redirect");
  } catch (error) {
    if (error.digest !== "NEXT_REDIRECT;fixture;") throw error;
    return new URL(error.path, "https://fixture.test");
  }
}

function nodes(element, predicate) {
  if (Array.isArray(element)) return element.flatMap((x) => nodes(x, predicate));
  if (!isValidElement(element)) return [];
  return [...(predicate(element) ? [element] : []), ...nodes(element.props.children, predicate)];
}

test("Receiving Queue and history use one receipt action; racing copies only apply stock once", async () => {
  reset();
  queue = [state.orders[0]];
  referer += "?supplier=Fixture";
  const view = await receivingPage({ searchParams: Promise.resolve({}) });
  const actionForm = nodes(view, (el) => el.type === "form" && el.props.action === orderAction);
  assert.equal(actionForm.length, 1);
  assert.equal(nodes(actionForm, (el) => el.props.name === "receivedQty").length, 0);
  synchronizeInitialReads(2);
  const pair = await Promise.all([
    redirected(actionForm[0].props.action, "fixture-1"),
    redirected(orderAction, "fixture-1"),
  ]);
  assert.ok(pair.every((u) => u.pathname === receivingPath && u.searchParams.get("ok") === "1"));
  assert.ok(pair.every((u) => u.searchParams.get("supplier") === "Fixture"));
  assert.deepEqual(state.stock, { id: itemId, onHandQty: 13, orderedQty: 10 });
  assert.equal(state.orders[0].status, "ADDED_TO_INVENTORY");
  assert.equal(notifications.length, 1);
  assert.deepEqual(events.filter(([op]) => op === "reread").map((e) => e[2]), ["ARRIVED", "ADDED_TO_INVENTORY"]);
  assert.ok(events.some(([operation, path]) => operation === "revalidate" && path === receivingPath));
});

test("partial receipt preserves one ordered remainder, assignments, apportioned costs and the waiter", async () => {
  reset();
  synchronizeInitialReads(2);
  const pair = await Promise.all([
    redirected(orderAction, "fixture-1", "2"), redirected(orderAction, "fixture-1", "2"),
  ]);
  barrier = null;
  const replay = await redirected(orderAction, "fixture-1", "2");
  assert.ok(pair.concat(replay).every((u) => u.searchParams.get("ok") === "1"));
  assert.deepEqual(state.stock, { id: itemId, onHandQty: 10, orderedQty: 13 });
  assert.equal(notifications.length, 1);
  assert.equal(state.orders.length, 2);
  const [received, remainder] = state.orders;
  assert.deepEqual([received.quantity, received.status, received.shippingCost.toFixed(2), received.taxCost.toFixed(2)],
    [2, "ADDED_TO_INVENTORY", "2.00", "1.00"]);
  assert.deepEqual([remainder.quantity, remainder.status, remainder.shippingCost.toFixed(2), remainder.taxCost.toFixed(2)],
    [3, "ORDERED", "3.00", "1.50"]);
  for (const key of ["vendor", "forStoreId", "forUserId", "createdByUserId", "hiddenFromUserLiveBoard", "supplierName", "supplierPartNumber"]) {
    assert.equal(remainder[key], received[key]);
  }
  assert.equal(remainder.arrivedAt, null);
  assert.equal(remainder.addedToInventoryAt, null);
  assert.match(received.note, /ADD_TO_INVENTORY.*received=2; remaining=3/);
  assert.deepEqual(state.users[0].uiPreferences.notifications.liveOrderOrderIds, [remainder.id]);
});

test("receipt cannot overspend the ordered balance for two different orders on one item", async () => {
  reset({ orders: [freshOrder(), freshOrder("fixture-2")], orderedQty: 6 });
  synchronizeInitialReads(2);
  const pair = await Promise.all([redirected(orderAction, "fixture-1"), redirected(orderAction, "fixture-2")]);
  assert.equal(pair.filter((u) => u.searchParams.get("ok") === "1").length, 1);
  assert.equal(pair.filter((u) => /less than received/.test(u.searchParams.get("error") || "")).length, 1);
  assert.equal(state.stock.orderedQty, 1);
  assert.equal(state.stock.onHandQty, 13);
  assert.equal(state.orders.filter((o) => o.status === "ARRIVED").length, 1);
});

test("a failed guarded phase update rolls back stock, split line and notification", async () => {
  reset();
  referer += "?ok=1";
  const unchanged = JSON.stringify(state);
  failStatusWrite = true;
  const result = await redirected(orderAction, "fixture-1", "2");
  assert.match(result.searchParams.get("error"), /status changed/);
  assert.equal(result.searchParams.get("ok"), null);
  assert.equal(JSON.stringify(state), unchanged);
  assert.equal(notifications.length, 0);
});

test("non-arrived and malformed receipts are rejected; view-only sees no action", async () => {
  reset({ orders: [freshOrder("fixture-1", "ORDERED"), freshOrder("fixture-2", "CANCELLED")] });
  for (const id of ["fixture-1", "fixture-2"]) {
    assert.match((await redirected(orderAction, id)).searchParams.get("error"), /marked as arrived/);
  }
  for (const bad of ["2.4", "0", "-1", "abc", "Infinity"]) {
    assert.match((await redirected(orderAction, "fixture-1", bad)).searchParams.get("error"), /positive whole/);
  }
  assert.equal(state.stock.onHandQty, 8);
  permissions = [Permission.ADMIN_VIEW_ITEMS];
  queue = [freshOrder()];
  const view = await receivingPage({ searchParams: Promise.resolve({}) });
  assert.equal(nodes(view, (el) => el.type === "form" && el.props.action === orderAction).length, 0);
  const denied = await redirected(orderAction, "fixture-1");
  assert.equal(denied.searchParams.get("error"), "Forbidden");
});

test("notification failure after commit reports success with a warning, not a stock error", async () => {
  reset();
  failNotification = true;
  referer += "?error=stale";
  const oldError = console.error;
  const logged = [];
  console.error = (...args) => { logged.push(args); };
  try {
    const result = await redirected(orderAction, "fixture-1");
    assert.equal(state.stock.onHandQty, 13);
    assert.equal(result.searchParams.get("ok"), "1");
    assert.equal(result.searchParams.get("notifyFailed"), "1");
    assert.equal(result.searchParams.get("error"), null);
    assert.equal(logged.length, 1);
  } finally {
    console.error = oldError;
  }
});

test("active receipts older than the old 300-row cap stay accessible with history shown", async () => {
  reset();
  queue = [];
  for (let i = 0; i < 320; i++) {
    const order = freshOrder("active-" + i);
    order.arrivedAt = new Date(1_000_000 + i * 1000);
    queue.push(order);
  }
  for (let i = 0; i < 405; i++) {
    const order = freshOrder("done-" + i, "ADDED_TO_INVENTORY");
    order.arrivedAt = order.addedToInventoryAt = new Date(2_000_000 + i * 1000);
    queue.push(order);
  }
  queue.push({ ...freshOrder("other-store"), forStoreId: "second-store" });
  const sp = { showCompleted: ["0", "1"], forStoreId: "fixture-store" };
  const first = await receivingPage({ searchParams: Promise.resolve(sp) });
  assert.equal(nodes(first, (el) => el.type === "form" && el.props.action === orderAction).length, 75);
  assert.ok(nodes(first, (el) => typeof el.props.href === "string" &&
    el.props.href.includes("arrivedPage=2") && el.props.href.includes("forStoreId=fixture-store")).length);
  assert.ok(nodes(first, (el) => typeof el.props.href === "string" &&
    el.props.href.includes("completedPage=2") && el.props.href.includes("showCompleted=1")).length);
  const last = await receivingPage({ searchParams: Promise.resolve({ ...sp, arrivedPage: "999", completedPage: "2" }) });
  const activeIds = nodes(last, (el) => el.props.name === "id").map((el) => el.props.value);
  assert.equal(activeIds.length, 20);
  assert.ok(activeIds.includes("active-0"));
  assert.ok(!activeIds.includes("other-store"));
  const pages = await loadReceivingQueue({ count: async (where) => filteredQueue(where).length, findMany: async (args) => queryQueue(args) },
    { forStoreId: "fixture-store", forUserId: "fixture-tech" }, "ADDED_TO_INVENTORY", "2");
  assert.equal(pages.total, 405);
  assert.equal(pages.pageCount, 6);
  assert.equal(pages.rows.length, 75);
});
