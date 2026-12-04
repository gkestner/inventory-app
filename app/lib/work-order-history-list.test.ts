import assert from "node:assert/strict";
import test from "node:test";

import {
  canKeepOrAssignWorkOrderLocation,
  parseWorkOrderHistoryAnchor,
  workOrderHistoryHref,
  workOrderHistoryOrder,
  workOrderHistoryPageSize,
  workOrderHistoryWhere,
} from "./work-order-history-list";

test("work order history stays scoped to its owner, with stable tie-breaking", () => {
  const time = new Date("2026-12-01T14:00:00.000Z");
  assert.deepEqual(workOrderHistoryOrder, [{ createdAt: "desc" }, { id: "desc" }]);
  assert.deepEqual(workOrderHistoryWhere("tech-a"), { createdByUserId: "tech-a" });
  assert.deepEqual(workOrderHistoryWhere("tech-a", { id: "work-025", createdAt: time }), {
    createdByUserId: "tech-a",
    OR: [{ createdAt: { lt: time } }, { createdAt: time, id: { lt: "work-025" } }],
  });
});

test("new activity does not push an older order out of the next history page", () => {
  const time = new Date("2026-12-01T14:00:00.000Z");
  const older = new Date("2026-11-30T14:00:00.000Z");
  const staged = Array.from({ length: 50 }, (_, n) => ({
    id: "work-" + String(n + 1).padStart(3, "0"),
    createdAt: n < 10 ? older : time,
    createdByUserId: "tech-a",
  })).reverse();
  const firstPage = staged.slice(0, workOrderHistoryPageSize);
  const last = firstPage.at(-1)!;
  const scope = workOrderHistoryWhere("tech-a", last);
  const later = [
    { id: "new-work", createdAt: new Date("2026-12-02T14:00:00.000Z"), createdByUserId: "tech-a" },
    { id: "other-owner", createdAt: older, createdByUserId: "tech-b" },
    ...staged,
  ];
  const [priorDate, priorIdAtSameTime] = scope.OR ?? [];
  assert.deepEqual(priorDate, { createdAt: { lt: last.createdAt } });
  assert.deepEqual(priorIdAtSameTime, { createdAt: last.createdAt, id: { lt: last.id } });
  const olderPage = later.filter((order) => order.createdByUserId === scope.createdByUserId
    && (order.createdAt < last.createdAt || (+order.createdAt === +last.createdAt && order.id < last.id)));
  assert.deepEqual([...firstPage, ...olderPage], staged);
  assert.equal(new Set([...firstPage, ...olderPage].map((order) => order.id)).size, 50);
});

test("history only accepts a single valid cursor and uses the local history section", () => {
  assert.equal(parseWorkOrderHistoryAnchor("work-123"), "work-123");
  assert.equal(parseWorkOrderHistoryAnchor(["work-123", "work-456"]), null);
  assert.equal(parseWorkOrderHistoryAnchor("https://example.test/"), null);
  assert.equal(parseWorkOrderHistoryAnchor("a".repeat(101)), null);
  assert.equal(workOrderHistoryHref("work-123"), "/maintenance/work-orders?olderThan=work-123#work-order-history");
  assert.equal(workOrderHistoryHref(), "/maintenance/work-orders#work-order-history");
});

test("saving a work order can keep its historical store without permitting an unauthorized reassignment", () => {
  const assigned = new Set(["current-assignment"]);
  assert(canKeepOrAssignWorkOrderLocation("older-store", "older-store", assigned));
  assert(canKeepOrAssignWorkOrderLocation("older-store", "current-assignment", assigned));
  assert(!canKeepOrAssignWorkOrderLocation("older-store", "different-unassigned-store", assigned));
  assert(!canKeepOrAssignWorkOrderLocation("older-store", "", assigned));
});
