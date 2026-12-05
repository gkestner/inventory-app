import assert from "node:assert/strict";
import test from "node:test";
import { inventoryQueueHref, queueRememberedFilters, readInventoryQueueViews, rememberInventoryQueueVisit } from "../components/inventory-queue/queue-filters";
import { inventoryQueueScope } from "./inventory-queue-scope";

test("queue only remembers enumerated view controls, never queries, user IDs, pagination, or messages", () => {
  const allow = queueRememberedFilters("alerts", { status: "all", type: "BELOW_MIN", perPage: "50",
    q: "thermostat 369", userId: "staff-1", page: "4", ok: "updated" });
  assert.equal(allow, "status=all&type=BELOW_MIN&perPage=50");
  assert.equal(queueRememberedFilters("arrived", { showCompleted: ["1", "1"], status: "all" }), "");
  assert.equal(inventoryQueueHref("alerts", "status=all&type=BELOW_MIN&page=4&q=old&redirect=https%3A%2F%2Fexample.test", "oven, 369"),
    "/admin/inventory-alerts?status=all&type=BELOW_MIN&q=oven%2C+369");
  assert.equal(inventoryQueueHref("ordering", "sortDir=up&view=supplier&focus=green", " "), "/admin/reports/needs-ordering?view=supplier");
});

test("stored filters remain isolated by user and the Reset link clears the view", () => {
  const staff = inventoryQueueScope({ id: "person-1", email: "first@example.test" });
  const other = inventoryQueueScope({ id: "person-2", email: "second@example.test" });
  assert(staff && other && staff !== other);
  assert.equal(inventoryQueueScope({ id: "person-1" }), staff);
  assert.equal(inventoryQueueScope({ email: " TEST@EXAMPLE.TEST " }), inventoryQueueScope({ email: "test@example.test" }));
  assert.equal(inventoryQueueScope({}), undefined);
  const map = new Map<string,string>();
  const mock = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
  };
  rememberInventoryQueueVisit(mock, staff, "arrived", "showCompleted=1");
  assert.equal(readInventoryQueueViews(mock, staff).arrived, "showCompleted=1");
  assert.equal(readInventoryQueueViews(mock, other).arrived, undefined);
  rememberInventoryQueueVisit(mock, staff, "arrived", "");
  assert.equal(readInventoryQueueViews(mock, staff).arrived, undefined);
});
