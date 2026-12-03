import { normalizeWorkOrderNotes } from "./work-order-notes-text";

export type NotesSaveResult =
  | { kind: "saved" | "conflict"; notes: string; updatedAt: string }
  | { kind: "error"; message: string };

type Draft = { notes: string; baseNotes: string };
type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;
export type NotesSnapshot = {
  notes: string;
  baseNotes: string;
  phase: "saved" | "pending" | "saving" | "error" | "conflict";
  localSaved: boolean;
  message: string;
  serverNotes: string | null;
};

export function workOrderNotesDraftKey(userId: string, workOrderId: string) {
  return `work-order-notes:v1:${encodeURIComponent(userId)}:${encodeURIComponent(workOrderId)}`;
}

export function notesSnapshot(notes: string): NotesSnapshot {
  notes = normalizeWorkOrderNotes(notes);
  return { notes, baseNotes: notes, phase: "saved", localSaved: false, message: "Notes saved.", serverNotes: null };
}

export class WorkOrderNotesDraft {
  private snapshot: NotesSnapshot;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inFlight: Promise<boolean> | null = null;
  private serverUpdatedAt: string;

  constructor(
    private key: string,
    notes: string,
    updatedAt: string,
    private storage: Storage,
    private save: (notes: string, baseNotes: string) => Promise<NotesSaveResult>,
  ) {
    notes = normalizeWorkOrderNotes(notes);
    this.snapshot = notesSnapshot(notes);
    this.serverUpdatedAt = updatedAt;
    try {
      const draft: unknown = JSON.parse(storage.getItem(key) ?? "null");
      if (draft && typeof draft === "object" && "notes" in draft && "baseNotes" in draft &&
          typeof draft.notes === "string" && typeof draft.baseNotes === "string") {
        const draftNotes = normalizeWorkOrderNotes(draft.notes);
        const draftBase = normalizeWorkOrderNotes(draft.baseNotes);
        if (draftNotes === notes) storage.removeItem(key);
        else {
          this.snapshot = { ...this.snapshot, notes: draftNotes, baseNotes: draftBase, localSaved: true,
            phase: draftBase === notes ? "pending" : "conflict",
            message: "Recovered your unfinished notes.", serverNotes: draftBase === notes ? null : notes };
        }
      }
    } catch { /* Storage may be disabled; server autosave still works. */ }
  }

  getSnapshot = () => this.snapshot;
  setSave(save: (notes: string, baseNotes: string) => Promise<NotesSaveResult>) { this.save = save; }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.snapshot.phase === "pending") this.schedule();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) { clearTimeout(this.timer); void this.flush(); }
    };
  };

  private publish(next: NotesSnapshot) {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }

  private persist(notes: string, baseNotes: string) {
    try { this.storage.setItem(this.key, JSON.stringify({ notes, baseNotes } satisfies Draft)); return true; }
    catch { return false; }
  }

  private clearDraft(notes: string) {
    try {
      const draft = JSON.parse(this.storage.getItem(this.key) ?? "null") as Draft | null;
      // A second tab may already have stored a newer unfinished edit.
      if (draft && normalizeWorkOrderNotes(draft.notes) === notes) this.storage.removeItem(this.key);
    } catch { /* Leave the recovery copy alone if storage is unavailable. */ }
  }

  private schedule(delay = 1000) {
    clearTimeout(this.timer);
    if (this.listeners.size) this.timer = setTimeout(() => { void this.flush(); }, delay);
  }

  edit(notes: string) {
    notes = normalizeWorkOrderNotes(notes);
    const current = this.snapshot;
    const localSaved = this.persist(notes, current.baseNotes);
    this.publish({ ...current, notes, localSaved,
      phase: current.phase === "conflict" ? "conflict" : "pending", message: "Saving notes…" });
    if (current.phase !== "conflict") this.schedule();
  }

  receiveServerNotes(notes: string, updatedAt: string) {
    notes = normalizeWorkOrderNotes(notes);
    if (updatedAt <= this.serverUpdatedAt) return;
    this.serverUpdatedAt = updatedAt;
    const current = this.snapshot;
    if (current.notes === notes || (current.phase === "saved" && !this.inFlight)) {
      this.clearDraft(current.notes);
      this.publish(notesSnapshot(notes));
    } else if (notes !== current.baseNotes) {
      clearTimeout(this.timer);
      this.publish({ ...current, phase: "conflict", serverNotes: notes });
    }
  }

  useSavedNotes() {
    const notes = this.snapshot.serverNotes;
    if (notes === null) return;
    this.clearDraft(this.snapshot.notes);
    this.publish(notesSnapshot(notes));
  }

  keepMyNotes() {
    const current = this.snapshot;
    if (current.serverNotes === null) return;
    this.publish({ ...current, baseNotes: current.serverNotes, serverNotes: null, phase: "pending",
      localSaved: this.persist(current.notes, current.serverNotes) });
    void this.flush();
  }

  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.inFlight) {
      if (!(await this.inFlight)) return false;
      return this.flush();
    }
    const current = this.snapshot;
    if (current.phase === "conflict") return false;
    if (current.phase === "saved") return true;

    const { notes, baseNotes } = current;
    this.publish({ ...current, phase: "saving", message: "Saving notes…" });
    this.inFlight = (async () => {
      try {
        const response = await this.save(notes, baseNotes);
        const result = response.kind === "error" ? response : { ...response, notes: normalizeWorkOrderNotes(response.notes) };
        const latest = this.snapshot;
        if (result.kind === "error") {
          this.publish({ ...latest, phase: "error", message: result.message });
          this.schedule(15000);
          return false;
        }
        // An older response must not dismiss a conflict discovered by a newer
        // server render while that request was still in flight.
        if (result.updatedAt < this.serverUpdatedAt && latest.phase === "conflict") return false;
        if (result.updatedAt > this.serverUpdatedAt) this.serverUpdatedAt = result.updatedAt;
        if (result.notes === latest.notes) {
          this.clearDraft(latest.notes);
          this.publish(notesSnapshot(latest.notes));
          return true;
        }
        if (result.kind === "conflict") {
          this.publish({ ...latest, phase: "conflict", serverNotes: result.notes });
          return false;
        }
        if (latest.notes === notes) {
          this.clearDraft(notes);
          this.publish(notesSnapshot(notes));
        } else {
          this.publish({ ...latest, baseNotes: notes, phase: "pending", localSaved: this.persist(latest.notes, notes) });
          this.schedule();
        }
        return true;
      } catch {
        this.publish({ ...this.snapshot, phase: "error", message: "Unable to sync notes. Retrying when connected." });
        this.schedule(15000);
        return false;
      }
    })();
    try { return await this.inFlight; }
    finally { this.inFlight = null; }
  }
}

