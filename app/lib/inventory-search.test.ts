import test from "node:test";
import assert from "node:assert/strict";
import { buildInventorySearchConditions, buildInventorySearchWhere, inventoryCommentRedirect, inventoryItemSearchMatches, inventoryParam, parseInventoryItemSearch } from "./inventory-search";

test("blank search keeps filters; punctuation never returns the whole catalog", () => {
  assert.deepEqual(buildInventorySearchWhere("  ", true), { AND: [{ active: true }] });
  assert.deepEqual(buildInventorySearchWhere("--- #!!!", null), { AND: [{ id: { in: [] } }] });
});
test("one-character and label searches are not treated as a blank search", () => {
  assert.match(JSON.stringify(buildInventorySearchWhere("X", null)), /"contains":"x"/);
  assert.match(JSON.stringify(buildInventorySearchWhere("#０００５", null)), /"labelNumber":5/);
  assert.match(JSON.stringify(buildInventorySearchWhere("12-3", null)), /"contains":"12".*"contains":"3"/);
});
test("repeated URL values cannot crash the lookup and comment feedback stays in Inventory", () => {
  assert.equal(inventoryParam(["379007", "extra"]), "379007");
  assert.equal(inventoryCommentRedirect("//another.invalid/", "not-saved"), "/inventory?commentStatus=not-saved");
  assert.equal(inventoryCommentRedirect("/inventory?q=blade&commentStatus=saved", "cleared"), "/inventory?q=blade&commentStatus=cleared");
});

test("compound inventory queries require all terms and match digits within parts or SKUs", () => {
  const rows = [
    { id: "a", name: "Igniter", category: "Oven", sku: "A-13690", partNumber: "x", labelNumber: 12 },
    { id: "b", name: "Brush", category: "Cleaning", partNumber: "P369X", labelNumber: 13 },
    { id: "c", name: "Heating element", category: "Oven", partNumber: "P123X", labelNumber: 14 },
    { id: "d", name: "Control", category: "Oven", partNumber: "P100X", labelNumber: 369 },
  ];
  assert.deepEqual(parseInventoryItemSearch(" oven , ３６９, oven "), ["oven", "369"]);
  assert.deepEqual(rows.filter((item) => inventoryItemSearchMatches(item, "369")).map((r) => r.id), ["a", "b", "d"]);
  for (const query of ["oven, 369", "369, OVEN", "oven, 369,"]) {
    assert.deepEqual(rows.filter((item) => inventoryItemSearchMatches(item, query)).map((r) => r.id), ["a", "d"]);
  }
  assert.equal(inventoryItemSearchMatches(rows[3], "ITEM# 0369"), true);
  assert.equal(inventoryItemSearchMatches(rows[0], ",,"), false);
  const clauses = buildInventorySearchConditions("oven, 369");
  assert.equal(clauses.length, 2);
  assert.match(JSON.stringify(clauses[0]), /"category":\{"contains":"oven"/);
  assert.match(JSON.stringify(clauses[1]), /"partNumber":\{"contains":"369"/);
});
