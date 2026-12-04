/* eslint-disable @typescript-eslint/no-require-imports -- The CommonJS harness registers tsx first. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { buildOrderSearchWhere } = require("../app/lib/inventory-order-search.ts");
const { buildCheckoutSearchWhere, buildCheckoutStoreScope } = require("../app/lib/inventory-checkout-search.ts");
const { inventorySearchSql } = require("../app/lib/inventory-search-sql.ts");
const { needsOrderingReportQuery } = require("../app/lib/needs-ordering-report.ts");

const textContains = (contains) => ({ contains, mode: "insensitive" });

test("all words are required but a part-number fragment and supplier can match different fields", () => {
  const query = buildOrderSearchWhere("KITCHEN, 369");
  assert.equal(query.AND.length, 2);
  assert.deepEqual(query.AND[0].OR.find((clause) => clause.supplierName), { supplierName: textContains("kitchen") });
  const itemMatches = query.AND[1].OR.find((clause) => clause.item).item.OR;
  assert.deepEqual(itemMatches.find((clause) => clause.partNumber), { partNumber: textContains("369") });
  assert.deepEqual(itemMatches.find((clause) => clause.labelNumber), { labelNumber: 369 });
  assert.deepEqual(buildOrderSearchWhere("  "), {});
});

test("checkout history matches historical snapshots and exact labels without querying protected item metadata", () => {
  const query = buildCheckoutSearchWhere("pizza, 0037");
  assert.equal(query.AND.length, 2);
  assert.deepEqual(query.AND[0].OR.find((clause) => clause.storeName), { storeName: textContains("pizza") });
  assert.ok(!query.AND[0].OR.some((clause) => clause.item));
  assert.deepEqual(query.AND[1].OR.find((clause) => clause.item), { item: { OR: [{ labelNumber: 37 }] } });
  assert.deepEqual(query.AND[1].OR.find((clause) => clause.partNumberSnapshot), { partNumberSnapshot: textContains("0037") });

  const report = buildCheckoutSearchWhere("pizza", true);
  assert.ok(report.AND[0].OR[0].item.OR.some((clause) => clause.partNumber));
  assert.ok(!report.AND[0].OR[0].item.OR.some((clause) => clause.description));
});

test("checkout selected store cannot replace the assigned-store scope", () => {
  const assignments = ["store-1", "store-7"];
  assert.deepEqual(buildCheckoutStoreScope(false, assignments, ""), { storeId: { in: assignments } });
  assert.deepEqual(buildCheckoutStoreScope(false, assignments, "store-7"), { storeId: { in: ["store-7"] } });
  assert.deepEqual(buildCheckoutStoreScope(false, assignments, "not-assigned"), { storeId: { in: [] } });
  assert.deepEqual(buildCheckoutStoreScope(true, assignments, "any-store"), { storeId: "any-store" });
});

test("raw reports bind each parsed term, AND their alternatives, and match safe exact labels only", () => {
  const statement = inventorySearchSql("oven, 00369 %%");
  assert.match(statement.text, /\) AND \(/);
  assert.match(statement.text, /i\."partNumber"/);
  assert.match(statement.text, /i\."labelNumber" = \$/);
  assert.doesNotMatch(statement.text, /oven|00369|%/);
  assert.ok(statement.values.includes("oven"));
  assert.ok(statement.values.includes("00369"));
  assert.ok(statement.values.includes(369));
  assert.doesNotMatch(inventorySearchSql("99999999999").text, /labelNumber/);
  assert.match(inventorySearchSql(" , ").text, /FALSE/);
  assert.match(inventorySearchSql("").text, /TRUE/);
  assert.match(needsOrderingReportQuery("oven, 00369").text, /\) AND \(/);
  assert.ok(needsOrderingReportQuery("oven, 00369").values.includes("oven"));
});

test("supplier part search requires both terms on the same part, or in its supplier profile", () => {
  const { filterSupplierDirectory } = require("../app/lib/supplier-directory.ts");
  const rows = [
    { displayName: "Parts Depot", aliases: [], partSearch: ["Gasket A369 Oven"] },
    { displayName: "Parts House", aliases: [], partSearch: ["Gasket A369 Freezer", "Switch P02 Oven"] },
    { displayName: "Oven Depot", aliases: [], partSearch: ["A369 Gasket"] },
  ];
  assert.deepEqual(filterSupplierDirectory(rows, "oven, 369"), [rows[0], rows[2]]);
});
