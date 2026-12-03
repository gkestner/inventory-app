import { normalizeWorkOrderNotes } from "./work-order-notes-text";

export const NOTES_CONFLICT_MESSAGE = "These notes changed in another window. Review the saved notes before continuing.";

export type WorkOrderNotesDb = {
  workOrder: {
    updateMany(args: {
      where: {
        id: string;
        OR?: Array<{ notes: string | null }>;
        status?: { in: Array<"DRAFT" | "SUBMITTED" | "FINALIZED"> };
        createdByUserId?: string;
        endTime?: null;
      };
      data: { notes: string | null; updatedByUserId?: string };
    }): Promise<{ count: number }>;
    findUnique(args: {
      where: { id: string };
      select: { notes: true; updatedAt: true };
    }): Promise<{ notes: string | null; updatedAt: Date } | null>;
  };
};

// Compare the notes themselves: uploads and timer changes also change updatedAt.
// The conditional UPDATE prevents a delayed save from erasing newer notes.
export async function saveWorkOrderNotes(
  db: WorkOrderNotesDb,
  id: string,
  notes: string,
  baseNotes: string | null,
  options: {
    actorUserId?: string;
    createdByUserId?: string;
    statuses?: Array<"DRAFT" | "SUBMITTED" | "FINALIZED">;
    openOnly?: boolean;
  } = {},
) {
  notes = normalizeWorkOrderNotes(notes);
  if (baseNotes !== null) baseNotes = normalizeWorkOrderNotes(baseNotes);
  const original = await db.workOrder.findUnique({ where: { id }, select: { notes: true, updatedAt: true } });
  if (!original) throw new Error("Work order not found.");
  const originalNotes = normalizeWorkOrderNotes(original.notes ?? "");
  if (baseNotes !== null && originalNotes !== baseNotes) {
    return { saved: originalNotes === notes, notes: originalNotes, updatedAt: original.updatedAt.toISOString() };
  }
  const result = await db.workOrder.updateMany({
    where: {
      id,
      // Compare the exact stored representation atomically after checking its
      // normalized text. A genuine edit between the read and write still wins.
      OR: [{ notes: original.notes }],
      ...(options.createdByUserId ? { createdByUserId: options.createdByUserId } : {}),
      ...(options.statuses ? { status: { in: options.statuses } } : {}),
      ...(options.openOnly ? { endTime: null } : {}),
    },
    data: { notes: notes === "" ? null : notes, ...(options.actorUserId ? { updatedByUserId: options.actorUserId } : {}) },
  });
  const current = await db.workOrder.findUnique({ where: { id }, select: { notes: true, updatedAt: true } });
  if (!current) throw new Error("Work order not found.");
  const currentNotes = normalizeWorkOrderNotes(current.notes ?? "");
  return { saved: result.count === 1 || currentNotes === notes, notes: currentNotes, updatedAt: current.updatedAt.toISOString() };
}

// Older, already-open forms can still save normally during deployment.
export async function saveWorkOrderFormNotes(db: WorkOrderNotesDb, id: string, formData: FormData, actorUserId?: string) {
  const notes = String(formData.get("notes") ?? "");
  const base = formData.get("notesBase");
  const result = await saveWorkOrderNotes(db, id, notes, typeof base === "string" ? base : null, { actorUserId });
  if (!result.saved) throw new Error(NOTES_CONFLICT_MESSAGE);
}

