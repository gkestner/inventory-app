import assert from "node:assert/strict";
import { test } from "node:test";
import { Permission, Role } from "@prisma/client";
import { WorkOrderNotesDraft, workOrderNotesDraftKey, type NotesSaveResult } from "./work-order-notes-draft";
import { NOTES_CONFLICT_MESSAGE, saveWorkOrderFormNotes, saveWorkOrderNotes, type WorkOrderNotesDb } from "./work-order-notes";
import { canSaveWorkOrderNotes } from "./work-order-notes-access";
import type { LoadedPermissions } from "./permissions";

const savedAt = "2026-12-01T15:00:00.000Z";
const later = "2026-12-01T18:00:00.000Z";
const key = workOrderNotesDraftKey("technician", "same-work-order");
function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}
const saved = async (notes: string): Promise<NotesSaveResult> => ({ kind: "saved", notes, updatedAt: later });

test("notes are stored immediately and recovered after a long break, reload, or login", async () => {
  const storage = memoryStorage();
  const first = new WorkOrderNotesDraft(key, "", savedAt, storage, saved);
  first.edit("Checked oven.\nWaiting on parts.");
  assert.equal(JSON.parse(storage.getItem(key)!).notes, "Checked oven.\nWaiting on parts.");
  const reopened = new WorkOrderNotesDraft(key, "", savedAt, storage, saved);
  assert.equal(reopened.getSnapshot().notes, first.getSnapshot().notes);
  assert.equal(reopened.getSnapshot().phase, "pending");
  assert.equal(await reopened.flush(), true);
  assert.equal(reopened.getSnapshot().phase, "saved");
  assert.equal(storage.getItem(key), null);
});

test("different users and work orders cannot inherit another draft", () => {
  const storage = memoryStorage();
  const first = new WorkOrderNotesDraft(key, "", savedAt, storage, saved);
  first.edit("Private work notes");
  for (const otherKey of [workOrderNotesDraftKey("another-user", "same-work-order"), workOrderNotesDraftKey("technician", "another-order")]) {
    assert.equal(new WorkOrderNotesDraft(otherKey, "", savedAt, storage, saved).getSnapshot().notes, "");
  }
});

test("offline or expired-session saves keep the entire draft until a successful retry", async () => {
  const storage = memoryStorage();
  let connected = false;
  const draft = new WorkOrderNotesDraft(key, "Initial note", savedAt, storage, async (notes) =>
    connected ? saved(notes) : { kind: "error", message: "Sign in again to sync your notes." });
  draft.edit("Initial note\nAdded after lunch");
  assert.equal(await draft.flush(), false);
  assert.equal(draft.getSnapshot().localSaved, true);
  assert.equal(draft.getSnapshot().notes, "Initial note\nAdded after lunch");
  assert.ok(storage.getItem(key));
  connected = true;
  assert.equal(await draft.flush(), true);
  assert.equal(storage.getItem(key), null);
});

test("typing during a slow save preserves later text and serializes the next save", async () => {
  const storage = memoryStorage();
  let finish!: (result: NotesSaveResult) => void;
  const calls: string[][] = [];
  const draft = new WorkOrderNotesDraft(key, "", savedAt, storage, async (notes, base) => {
    calls.push([notes, base]);
    if (calls.length === 1) return new Promise((resolve) => { finish = resolve; });
    return saved(notes);
  });
  draft.edit("First entry");
  const pending = draft.flush();
  draft.edit("First entry\nSecond entry");
  const finalFlush = draft.flush();
  assert.equal(calls.length, 1);
  finish({ kind: "saved", notes: "First entry", updatedAt: later });
  await pending;
  assert.equal(await finalFlush, true);
  assert.deepEqual(calls, [["First entry", ""], ["First entry\nSecond entry", "First entry"]]);
  assert.equal(draft.getSnapshot().notes, "First entry\nSecond entry");
  assert.equal(draft.getSnapshot().phase, "saved");
});

test("a recovered draft never automatically replaces notes saved by another window", async () => {
  const storage = memoryStorage();
  storage.setItem(key, JSON.stringify({ notes: "My unfinished entry", baseNotes: "Original" }));
  let writes = 0;
  const draft = new WorkOrderNotesDraft(key, "Another window's entry", later, storage, async (notes) => { writes++; return saved(notes); });
  assert.equal(await draft.flush(), false);
  assert.equal(writes, 0);
  assert.equal(draft.getSnapshot().notes, "My unfinished entry");
  assert.equal(draft.getSnapshot().serverNotes, "Another window's entry");
  draft.useSavedNotes();
  assert.equal(draft.getSnapshot().notes, "Another window's entry");
  assert.equal(storage.getItem(key), null);
});

test("server conflicts retain local edits until the user reviews and chooses a version", async () => {
  const storage = memoryStorage();
  const calls: string[][] = [];
  const draft = new WorkOrderNotesDraft(key, "Original", savedAt, storage, async (notes, base) => {
    calls.push([notes, base]);
    return calls.length === 1 ? { kind: "conflict", notes: "Saved elsewhere", updatedAt: later } : saved(notes);
  });
  draft.edit("My entry");
  assert.equal(await draft.flush(), false);
  assert.ok(storage.getItem(key));
  draft.keepMyNotes();
  await draft.flush();
  assert.deepEqual(calls, [["My entry", "Original"], ["My entry", "Saved elsewhere"]]);
  assert.equal(draft.getSnapshot().phase, "saved");
});

test("server refreshes and picture uploads preserve an unfinished edit", () => {
  const draft = new WorkOrderNotesDraft(key, "Original", savedAt, memoryStorage(), saved);
  draft.edit("Original plus new notes");
  draft.receiveServerNotes("Original", later);
  assert.equal(draft.getSnapshot().notes, "Original plus new notes");
  assert.equal(draft.getSnapshot().phase, "pending");
});

test("blocked or corrupted local storage does not prevent server saving", async () => {
  const broken = { getItem() { throw new Error("Denied"); }, setItem() { throw new Error("Denied"); }, removeItem() { throw new Error("Denied"); } };
  const draft = new WorkOrderNotesDraft(key, "", savedAt, broken, saved);
  draft.edit("Still save this");
  assert.equal(draft.getSnapshot().localSaved, false);
  assert.equal(await draft.flush(), true);
  const storage = memoryStorage();
  storage.setItem(key, "invalid json");
  assert.equal(new WorkOrderNotesDraft(key, "Saved notes", savedAt, storage, saved).getSnapshot().notes, "Saved notes");
});

test("an old response cannot dismiss a conflict detected during the request", async () => {
  let finish!: (result: NotesSaveResult) => void;
  const draft = new WorkOrderNotesDraft(key, "Original", savedAt, memoryStorage(), () => new Promise((resolve) => { finish = resolve; }));
  draft.edit("My entry");
  const pending = draft.flush();
  draft.receiveServerNotes("Newer server entry", "2026-12-01T19:00:00.000Z");
  finish({ kind: "saved", notes: "My entry", updatedAt: later });
  assert.equal(await pending, false);
  assert.equal(draft.getSnapshot().phase, "conflict");
  assert.equal(draft.getSnapshot().notes, "My entry");
  assert.equal(draft.getSnapshot().serverNotes, "Newer server entry");
});

test("debounced saves run without ending the work order", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let writes = 0;
  const draft = new WorkOrderNotesDraft(key, "", savedAt, memoryStorage(), async (notes) => { writes++; return saved(notes); });
  const unsubscribe = draft.subscribe(() => {});
  draft.edit("One");
  t.mock.timers.tick(500);
  draft.edit("One two");
  t.mock.timers.tick(999);
  assert.equal(writes, 0);
  t.mock.timers.tick(1);
  await draft.flush();
  assert.equal(writes, 1);
  assert.equal(draft.getSnapshot().notes, "One two");
  unsubscribe();
});

function dbFixture(notes: string | null) {
  const row = { notes, updatedAt: new Date(savedAt) };
  let writes = 0;
  const db: WorkOrderNotesDb = { workOrder: {
    async updateMany({ where, data }) {
      if (where.OR && !where.OR.some((entry) => entry.notes === row.notes)) return { count: 0 };
      row.notes = data.notes; row.updatedAt = new Date(later); writes++;
      return { count: 1 };
    },
    async findUnique() { return { ...row }; },
  } };
  return { db, row, get writes() { return writes; } };
}

test("delayed autosaves and stale full-form saves cannot erase a newer note", async () => {
  const f = dbFixture("Original");
  assert.equal((await saveWorkOrderNotes(f.db, "id", "Newer notes", "Original")).saved, true);
  const stale = await saveWorkOrderNotes(f.db, "id", "", "Original");
  assert.equal(stale.saved, false);
  assert.equal(stale.notes, "Newer notes");
  const form = new FormData(); form.set("notes", "Old notes"); form.set("notesBase", "Original");
  await assert.rejects(saveWorkOrderFormNotes(f.db, "id", form), { message: NOTES_CONFLICT_MESSAGE });
  assert.equal(f.row.notes, "Newer notes");
  assert.equal(f.writes, 1);
});

test("lost acknowledgements can retry safely, null notes match empty notes, and line breaks are preserved", async () => {
  const f = dbFixture(null);
  const text = "  Checked oven\nReplaced part\n";
  assert.equal((await saveWorkOrderNotes(f.db, "id", text, "")).saved, true);
  assert.equal((await saveWorkOrderNotes(f.db, "id", text, "")).saved, true);
  assert.equal(f.row.notes, text);
  assert.equal(f.writes, 1);
});

const permissions: LoadedPermissions = { userId: "tech", role: Role.EMPLOYEE, isAdmin: false, allowAll: false,
  permissions: new Set([Permission.SUBMIT_OWN_WORK_ORDERS]) };
test("autosave enforces ownership, existing submit/edit permissions, and archive restrictions", () => {
  const input = { actorUserId: "tech", ownerUserId: "tech", status: "DRAFT", endTime: null,
    mode: "complete" as const, permissions, adminAccess: false };
  assert.equal(canSaveWorkOrderNotes(input), true);
  assert.equal(canSaveWorkOrderNotes({ ...input, ownerUserId: "other" }), false);
  assert.equal(canSaveWorkOrderNotes({ ...input, status: "FINALIZED" }), false);
  assert.equal(canSaveWorkOrderNotes({ ...input, endTime: new Date() }), false);
  assert.equal(canSaveWorkOrderNotes({ ...input, permissions: { ...permissions, permissions: new Set() } }), false);
  assert.equal(canSaveWorkOrderNotes({ ...input, mode: "edit" }), false);
  assert.equal(canSaveWorkOrderNotes({ ...input, mode: "edit", status: "SUBMITTED",
    permissions: { ...permissions, permissions: new Set([Permission.UPDATE_OWN_WORK_ORDERS]) } }), true);
  assert.equal(canSaveWorkOrderNotes({ ...input, mode: "admin", ownerUserId: "other", status: "FINALIZED", adminAccess: true }), true);
});
