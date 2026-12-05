import assert from "node:assert/strict";
import test from "node:test";
import { InventoryAlertType, type Prisma } from "@prisma/client";
import { openInventoryAlertBacklog, readInventoryAlertBacklogApproval, resolveInventoryAlertBacklog } from "./inventory-alert-backlog";

const cutoff = new Date("2026-12-04T18:00:00Z");
const resolvedAt = new Date("2026-12-04T18:05:00Z");
const actor = { name: "Fixture User", id: "fixture-user" };
const filters = { storeName: { contains: "sample", mode: "insensitive" as const } };
const input = { filters, cutoff, actor, resolvedAt, includeTechRequests: false, technicianNote: "" };
const tech = InventoryAlertType.TECH_REQUEST_ORDER;

function form(choices: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(choices)) data.set(key, value);
  return data;
}

function fixture(n: number) {
  const writes: unknown[] = [];
  const reads: unknown[] = [];
  const sql: Prisma.Sql[] = [];
  const db = {
    inventoryAlert: {
      async updateMany(arg: unknown) { writes.push(arg); return { count: 451 }; },
      async findMany(arg: unknown) { reads.push(arg); return Array.from({ length: n }, (_, i) => ({ id: "sample-" + i })); },
    },
    async $executeRaw(statement: Prisma.Sql) {
      sql.push(statement);
      return statement.values.filter((value: unknown) => typeof value === "string" && value.startsWith("sample-")).length;
    },
  };
  return { db: db as unknown as Parameters<typeof resolveInventoryAlertBacklog>[0], writes, reads, sql };
}

test("requires a confirmation, protects reorder requests by default and requires notes when included", () => {
  assert.throws(() => readInventoryAlertBacklogApproval(form({})), /Confirm/);
  assert.deepEqual(readInventoryAlertBacklogApproval(form({ confirmBacklog: "yes" })), { includeTechRequests: false, technicianNote: "" });
  assert.throws(() => readInventoryAlertBacklogApproval(form({ confirmBacklog: "yes", includeTechRequests: "yes", technicianNote: " " })), /note/);
  assert.throws(() => readInventoryAlertBacklogApproval(form({ confirmBacklog: "yes", includeTechRequests: "yes", technicianNote: "x".repeat(301) })), /300/);
});

test("default operation updates every matching unresolved stock alert before snapshot once, without touching notes or requests", async () => {
  const f = fixture(15);
  assert.deepEqual(await resolveInventoryAlertBacklog(f.db, input), { stock: 451, requests: 0 });
  assert.deepEqual(f.writes, [{ where: { AND: [openInventoryAlertBacklog({ filters, cutoff }), { type: { not: tech } }] },
    data: { resolvedAt, resolvedByUserId: actor.id, resolvedByName: actor.name } }]);
  assert.deepEqual(openInventoryAlertBacklog({ filters, cutoff }), { AND: [filters, { resolvedAt: null, createdAt: { lte: cutoff } }] });
  assert.deepEqual(f.reads, []);
  assert.deepEqual(f.sql, []);
});

test("explicit inclusion batches matching request ids, preserves existing notes and binds note text as a parameter", async () => {
  const f = fixture(501);
  const note = "Backlog review: keep technician's original notes.";
  assert.deepEqual(await resolveInventoryAlertBacklog(f.db, { ...input, includeTechRequests: true, technicianNote: note }), { stock: 451, requests: 501 });
  assert.deepEqual(f.reads, [{ where: { AND: [openInventoryAlertBacklog({ filters, cutoff }), { type: tech }] }, select: { id: true } }]);
  assert.equal(f.sql.length, 2);
  for (const statement of f.sql) {
    assert.match(statement.text, /"note"\s*\|\| E'\\n'/);
    assert.match(statement.text, /"resolvedAt" IS NULL AND "createdAt" <= \$\d+/);
    assert(!statement.text.includes(note));
    assert(statement.values.some((value: unknown) => typeof value === "string" && value.endsWith(note)));
    assert(statement.values.includes(cutoff));
  }
});

test("invalid inclusion rejects before any database changes", async () => {
  const f = fixture(15);
  await assert.rejects(resolveInventoryAlertBacklog(f.db, { ...input, includeTechRequests: true }), /note/);
  assert.equal(f.writes.length, 0);
});
