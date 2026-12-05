"use client";

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore, type CSSProperties } from "react";
import { WorkOrderNotesDraft, notesSnapshot, workOrderNotesDraftKey, type NotesSaveResult } from "@/app/lib/work-order-notes-draft";

// Both editors for an active order share one draft, including the collapsed list editor.
const drafts = new Map<string, WorkOrderNotesDraft>();
const noSubscribe = () => () => {};
const getClientReady = () => true;
const getServerReady = () => false;

type Props = {
  userId: string;
  workOrderId: string;
  initialNotes: string;
  updatedAt: string;
  mode?: "edit" | "complete" | "admin";
  style?: CSSProperties;
  placeholder?: string;
  showStatusFirst?: boolean;
};

export default function WorkOrderNotes({ userId, workOrderId, initialNotes, updatedAt, mode = "edit", style, placeholder, showStatusFirst = false }: Props) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const initial = useMemo(() => notesSnapshot(initialNotes), [initialNotes]);
  const getInitial = useCallback(() => initial, [initial]);
  const draft = useMemo(() => {
    if (typeof window === "undefined") return null;
    const key = workOrderNotesDraftKey(userId, workOrderId);
    let current = drafts.get(key);
    if (!current) {
      // Access to localStorage itself can throw in private/blocked-storage modes.
      const storage = {
        getItem: (key: string) => window.localStorage.getItem(key),
        setItem: (key: string, value: string) => window.localStorage.setItem(key, value),
        removeItem: (key: string) => window.localStorage.removeItem(key),
      };
      current = new WorkOrderNotesDraft(key, initialNotes, updatedAt, storage, async () => ({ kind: "error", message: "Waiting to sync notes." }));
      drafts.set(key, current);
    }
    current.setSave(async (notes, baseNotes): Promise<NotesSaveResult> => {
        const response = await fetch("/api/maintenance/work-orders/notes", {
          method: "POST", headers: { "Content-Type": "application/json" }, redirect: "manual",
          body: JSON.stringify({ workOrderId, notes, baseNotes, mode }),
          signal: AbortSignal.timeout(20000),
        });
        if (response.type === "opaqueredirect" || response.status === 401) {
          return { kind: "error", message: "Sign in again to sync your notes." };
        }
        const body = await response.json();
        if ((response.ok || response.status === 409) && typeof body.notes === "string" && typeof body.updatedAt === "string") {
          return { kind: response.ok ? "saved" : "conflict", notes: body.notes, updatedAt: body.updatedAt };
        }
        return { kind: "error", message: typeof body.error === "string" ? body.error : "Unable to sync notes. Retrying when connected." };
    });
    return current;
    // New server renders are reconciled below without replacing an unfinished draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, workOrderId, mode]);
  const snapshot = useSyncExternalStore(draft?.subscribe ?? noSubscribe, draft?.getSnapshot ?? getInitial, getInitial);
  const clientReady = useSyncExternalStore(noSubscribe, getClientReady, getServerReady);

  useEffect(() => { draft?.receiveServerNotes(initialNotes, updatedAt); }, [draft, initialNotes, updatedAt]);

  useEffect(() => {
    if (!draft) return;
    const sync = () => { void draft.flush(); };
    const visibility = () => { sync(); };
    const warnUnsaved = (event: BeforeUnloadEvent) => {
      if (draft.getSnapshot().phase !== "saved") { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("online", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("pagehide", sync);
    window.addEventListener("beforeunload", warnUnsaved);
    document.addEventListener("visibilitychange", visibility);

    // Finish any pending note save before End Day/End Work Order/Save Changes.
    // requestSubmit preserves the clicked button's server action and validation.
    const form = textarea.current?.form;
    let resubmitting = false;
    let submitting = false;
    const submit = async (event: SubmitEvent) => {
      if (resubmitting) { resubmitting = false; return; }
      event.preventDefault();
      if (submitting) return;
      submitting = true;
      const button = event.submitter;
      try {
        if (await draft.flush()) {
          // A resolved autosave can resume in the same submit-event dispatch.
          // Browsers ignore requestSubmit while that dispatch is still active,
          // so retry in a new task even when the notes were already saved.
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
          if (!form?.isConnected) return;
          // React's controlled hidden input must reflect the acknowledged base
          // before the browser snapshots FormData for the server action.
          const baseInput = form?.elements.namedItem("notesBase");
          if (baseInput instanceof HTMLInputElement) baseInput.value = draft.getSnapshot().baseNotes;
          resubmitting = true;
          form?.requestSubmit(button);
        }
      } finally { resubmitting = false; submitting = false; }
    };
    form?.addEventListener("submit", submit);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pagehide", sync);
      window.removeEventListener("beforeunload", warnUnsaved);
      document.removeEventListener("visibilitychange", visibility);
      form?.removeEventListener("submit", submit);
    };
  }, [draft]);

  const savedMessage = showStatusFirst
    ? `${clientReady && snapshot.notes ? "Notes are up to date." : "Autosave is on for notes."} Other fields save when you finish the job.`
    : "Notes saved automatically. Other fields save when you submit the form.";
  const status = (
    <span
      role="status"
      aria-live="polite"
      data-notes-phase={showStatusFirst && !clientReady ? undefined : snapshot.phase}
      style={{ fontSize: showStatusFirst ? 14 : 12, fontWeight: showStatusFirst ? 700 : 500 }}
    >
      {snapshot.phase === "conflict" ? "Notes changed in another window. Your draft is preserved; review both versions below."
        : snapshot.phase === "error" ? `${snapshot.message} ${snapshot.localSaved ? "Draft saved on this device." : "Keep this page open until notes are saved."}`
        : snapshot.phase === "saved" ? savedMessage
        : snapshot.localSaved ? "Draft saved on this device. Syncing notes…" : "Saving notes… Keep this page open."}
    </span>
  );

  return (
    <span style={{ display: "grid", gap: 6 }}>
      {showStatusFirst ? status : null}
      <textarea ref={textarea} name="notes" value={snapshot.notes} placeholder={placeholder} style={style}
        onChange={(event) => draft?.edit(event.target.value)} onBlur={() => { void draft?.flush(); }} />
      <input type="hidden" name="notesBase" value={snapshot.baseNotes} />
      {!showStatusFirst ? status : null}
      {snapshot.phase === "conflict" ? (
        <span style={{ display: "grid", gap: 6 }}>
          <span style={{ fontSize: 12 }}>Currently saved notes:</span>
          <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 13 }}>{snapshot.serverNotes || "(blank)"}</span>
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" onClick={() => draft?.useSavedNotes()}>Use saved notes</button>
            <button type="button" onClick={() => draft?.keepMyNotes()}>Save my notes instead</button>
          </span>
        </span>
      ) : null}
    </span>
  );
}
