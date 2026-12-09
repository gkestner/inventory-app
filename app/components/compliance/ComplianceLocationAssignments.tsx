"use client";

import { useId, useOptimistic, useState, useTransition, type FormEvent } from "react";
import EmailRecipientField from "./EmailRecipientField";
import RecipientPicker from "./RecipientPicker";
import styles from "./compliance.module.css";

export type ComplianceLocationAssignment = {
  id: string;
  label: string;
  assigned: boolean;
  reminderLocationId?: string;
  recipientIds: string[];
  recipientNames: string[];
  useLocationRecipients: boolean;
  locationEmails: string[];
  effectiveEmailCount: number;
};

type Result = { ok: true } | { ok: false; error: string };
type Action = (data: FormData) => Promise<Result>;

export default function ComplianceLocationAssignments({ listId, active, rows, saveAssignment, saveRecipients }: {
  listId: string; active: boolean; rows: ComplianceLocationAssignment[];
  saveAssignment: Action; saveRecipients: Action;
}) {
  const [opened, setOpened] = useState(false);
  const [search, setSearch] = useState("");
  const searchId = useId();
  const query = search.trim().toLowerCase();
  const filtered = rows.filter(({ label }) => label.toLowerCase().includes(query));
  return <details id={`manage-locations-${listId}`} className={styles.sectionSettings} onToggle={(event) => {
    if (event.currentTarget.open) setOpened(true);
  }}>
    <summary>Manage locations &amp; notifications <span className={styles.count}>{rows.filter(({ assigned }) => assigned).length} assigned</span></summary>
    {opened && <div className={styles.assignmentPanel}>
      <p className={styles.muted}>Check a location to include it in this category. Unchecking pauses its reminders without deleting history. Changes save as you go.</p>
      <div className={styles.assignmentSearch}>
        <label htmlFor={searchId}>Find a location</label>
        <input id={searchId} type="search" placeholder="Store number or name" value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>
      <div className={styles.assignmentRows}>
        {filtered.map((row) => <AssignmentRow key={row.id} {...{listId, row, active, saveAssignment, saveRecipients}} />)}
        {!filtered.length && <p className={styles.muted}>No matching locations.</p>}
      </div>
    </div>}
  </details>;
}

function AssignmentRow({ listId, row, active, saveAssignment, saveRecipients }: {
  listId: string; row: ComplianceLocationAssignment; active: boolean; saveAssignment: Action; saveRecipients: Action;
}) {
  const [assigned, setAssigned] = useOptimistic(row.assigned);
  const [assigning, startAssign] = useTransition();
  const [saving, startSave] = useTransition();
  const [assignmentError, setAssignmentError] = useState("");
  const [recipientFeedback, setRecipientFeedback] = useState<Result | null>(null);
  const [editing, setEditing] = useState(false);
  const [own, setOwn] = useState(row.useLocationRecipients);
  const [recipientReset, resetRecipientForm] = useState(0);

  function context(data = new FormData()) {
    data.set("listId", listId);
    data.set("locationId", row.id);
    if (row.reminderLocationId) data.set("reminderLocationId", row.reminderLocationId);
    return data;
  }
  function changeAssignment(next: boolean) {
    if (assigning || saving) return;
    setAssignmentError("");
    const data = context();
    data.set("assigned", next ? "1" : "0");
    startAssign(async () => {
      setAssigned(next);
      try {
        const result = await saveAssignment(data);
        if (!result.ok) setAssignmentError(result.error);
      } catch {
        setAssignmentError("Couldn’t save the location. Try again.");
      }
    });
  }
  function submitRecipients(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || assigning) return;
    const data = context(new FormData(event.currentTarget));
    setRecipientFeedback(null);
    startSave(async () => {
      try {
        setRecipientFeedback(await saveRecipients(data));
      } catch {
        setRecipientFeedback({ ok: false, error: "Couldn’t save the recipients. Try again." });
      }
    });
  }
  const names = [...row.recipientNames, ...(row.effectiveEmailCount ? [`${row.effectiveEmailCount} email-only`] : [])];
  const summary = !assigned || !active ? "Reminders paused" : names.join(", ") || "No recipients";
  return <div className={styles.assignmentRow}>
    <div className={styles.assignmentLine}>
      <label className={styles.assignmentLabel}>
        <input type="checkbox" checked={assigned} aria-label={`Assign ${row.label}`} disabled={assigning || saving} onChange={(event) => changeAssignment(event.target.checked)} />
        <strong>{row.label}</strong>
      </label>
      <span className={styles.assignmentRecipients} aria-live="polite">{assigning ? "Saving…" : summary}</span>
      <button type="button" className={styles.button} aria-label={`Notification recipients for ${row.label}`} aria-expanded={editing} onClick={() => {
        if (!editing) {
          setOwn(row.useLocationRecipients);
          setRecipientFeedback(null);
          resetRecipientForm((value) => value + 1);
        }
        setEditing(!editing);
      }}>{editing ? "Close" : "Set recipients"}</button>
    </div>
    {assignmentError && <p className={styles.error} role="alert">{assignmentError}</p>}
    {editing && <form key={recipientReset} onSubmit={submitRecipients} className={styles.routingForm} aria-label={`Recipients for ${row.label}`}>
      <label className={styles.assignmentSearch}>Notify
        <select name="useLocationRecipients" value={own ? "1" : "0"} onChange={(event) => setOwn(event.target.value === "1")}>
          <option value="0">Use category defaults</option>
          <option value="1">Choose recipients for this location</option>
        </select>
      </label>
      <div hidden={!own}>
        <RecipientPicker selectedIds={row.recipientIds} name="locationRecipientIds" label="Choose app users" />
        <EmailRecipientField addresses={row.locationEmails} />
      </div>
      <p className={styles.muted}>{own ? "After saving, only the recipients selected here will receive this location’s assigned reminders."
        : "This location follows the category’s default routing."}{!assigned ? " Reminders stay paused until the location is assigned." : ""}</p>
      {recipientFeedback && <p className={recipientFeedback.ok ? styles.success : styles.error} role={recipientFeedback.ok ? "status" : "alert"}>
        {recipientFeedback.ok ? "Recipients saved." : recipientFeedback.error}
      </p>}
      <div><button type="submit" className={styles.primary} disabled={saving || assigning}>{saving ? "Saving…" : "Save recipients"}</button></div>
    </form>}
  </div>;
}
