import test from "node:test";
import assert from "node:assert/strict";
import { buildInventorySearchWhere, inventoryCommentRedirect, inventoryParam } from "./inventory-search";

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
