"use client";

import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { createComplianceSectionAction } from "@/app/admin/notification-reminders/actions";
import { defaultComplianceLocationIds, type ComplianceCreateLocation } from "@/app/lib/compliance-create-locations";
import { DEFAULT_REMINDER_MONTHS } from "@/app/lib/reminder-dates";
import EmailRecipientField from "./EmailRecipientField";
import RecipientPicker from "./RecipientPicker";
import styles from "./compliance.module.css";

const retryMessage = "The section could not be saved. Your changes are still here; please try again.";

export default function CreateComplianceSection({ locations }: { locations: ComplianceCreateLocation[] }) {
  const [formVersion, setFormVersion] = useState(0);
  const [feedback, setFeedback] = useState<{ error: string } | { sectionId: string }>();
  const [pending, startTransition] = useTransition();
  const submitting = useRef(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const data = new FormData(event.currentTarget);
    submitting.current = true;
    setFeedback(undefined);
    startTransition(async () => {
      try {
        const result = await createComplianceSectionAction(data);
        if (!result.ok) {
          setFeedback({ error: result.error });
          return;
        }
        setFormVersion((current) => current + 1);
        setFeedback({ sectionId: result.sectionId });
      } catch {
        setFeedback({ error: retryMessage });
      } finally {
        submitting.current = false;
      }
    });
  }

  return <details className={styles.addSection}>
    <summary><span aria-hidden="true">＋</span> Add a compliance section <small>Inspections, testing, servicing, and renewals</small></summary>
    <form key={formVersion} method="post" onSubmit={submit} aria-label="Create compliance section" aria-busy={pending}>
      <fieldset disabled={pending} className={styles.settingsForm} style={{ border: 0, padding: 0, marginInline: 0, minInlineSize: 0 }}>
        <input type="hidden" name="active" value="on" />
        <input type="hidden" name="sortOrder" value={1000} />
        <label>Section name<input name="name" required maxLength={160} placeholder="e.g. Fire extinguisher testing" /></label>
        <label>Repeat every (months)<input name="defaultIntervalMonths" type="number" min="1" max="120" defaultValue={DEFAULT_REMINDER_MONTHS} required /></label>
        <label className={styles.full}>Description<textarea name="description" maxLength={500} rows={2} placeholder="What should be checked or recorded?" /></label>
        <CreationLocations locations={locations} />
        <div className={styles.full}><RecipientPicker selectedIds={[]} label="Default recipients (optional)" /></div>
        <EmailRecipientField />
        <p className={`${styles.muted} ${styles.full}`}>Defaults apply only when a location does not have its own recipients. You can assign recipients by location after creating the section.</p>
        {feedback && "error" in feedback && <p className={`${styles.error} ${styles.full}`} role="alert">{feedback.error}</p>}
        {feedback && "sectionId" in feedback && <p className={`${styles.success} ${styles.full}`} role="status">Compliance section created. <a href={`#section-${feedback.sectionId}`}>View section</a></p>}
        <div><button type="submit" className={styles.primary}>{pending ? "Creating section…" : "Create section"}</button></div>
      </fieldset>
    </form>
  </details>;
}

function CreationLocations({ locations }: { locations: ComplianceCreateLocation[] }) {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [assigned, setAssigned] = useState(() => new Set(defaultComplianceLocationIds(locations)));
  const search = query.trim().toLowerCase();
  const visible = locations.filter(({ name, locationNumber }) => `${locationNumber ?? ""} ${name}`.toLowerCase().includes(search));
  function toggle(id: string) {
    setAssigned((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  return <div className={`${styles.full} ${styles.recipientPicker}`}>
    <input type="hidden" name="assignedLocationsPresent" value="1" />
    {[...assigned].map((id) => <input key={id} type="hidden" name="assignedLocationIds" value={id} />)}
    <details>
      <summary>Assigned locations <span className={styles.count}>{assigned.size} of {locations.length} selected</span></summary>
      <div className={styles.pickerBody}>
        <label htmlFor={searchId}>Find a location</label>
        <input id={searchId} type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className={styles.pickerTools}>
          <button type="button" onClick={() => setAssigned(new Set(locations.map(({ id }) => id)))}>Select all locations</button>
          <button type="button" onClick={() => setAssigned(new Set())}>Clear locations</button>
        </div>
        <div className={styles.people}>
          {visible.map(({ id, name, locationNumber }) => <label key={id} className={styles.person}>
            <input type="checkbox" checked={assigned.has(id)} onChange={() => toggle(id)} />
            <span><strong>{locationNumber ? `${locationNumber} · ` : ""}{name}</strong></span>
          </label>)}
          {visible.length === 0 && <p className={styles.muted}>No matching locations.</p>}
        </div>
      </div>
    </details>
  </div>;
}
