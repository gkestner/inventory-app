"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { maxDashboardCards, metricCards, normalizeDashboardCards, type DashboardCard, type MetricId } from "./dashboard-cards";
import styles from "./admin-home.module.css";

export type DashboardMetric = {
  title: string;
  href: string;
  detail?: string;
  stats?: { label: string; value: string }[];
  unavailable?: boolean;
};

type Choice = { href: string; title: string };
type Props = {
  cards: DashboardCard[];
  available: MetricId[];
  metrics: Partial<Record<MetricId, DashboardMetric>>;
  shortcuts: Choice[];
  canEdit: boolean;
};

const metricTitles = new Map<string, string>(metricCards.map(({ id, title }) => [id, title]));

export default function DashboardCards({ cards, available, metrics, shortcuts, canEdit }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DashboardCard[]>(cards);
  const [saving, setSaving] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [status, setStatus] = useState("");
  const busy = saving || refreshing;
  const [kind, setKind] = useState<"metric" | "shortcut" | "note">("metric");
  const [choice, setChoice] = useState("");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const shortcutTitles = new Map(shortcuts.map(({ href, title }) => [href, title]));
  const unusedMetrics = available.filter((id) => !draft.some((card) => card.type === "metric" && card.id === id));
  const unusedShortcuts = shortcuts.filter(({ href }) => !draft.some((card) => card.type === "shortcut" && card.href === href));

  function addCard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const options = kind === "metric" ? unusedMetrics : unusedShortcuts.map(({ href }) => href);
    const value = options.includes(choice as MetricId) ? choice : options[0];
    const next = kind === "note" ? { type: "note", title, text: note }
      : kind === "metric" ? { type: "metric", id: value }
        : { type: "shortcut", href: value };
    const result = normalizeDashboardCards([...draft, next]);
    if (!result) {
      setStatus("Choose an available card or enter a unique note with a title and text.");
      return;
    }
    setDraft(result);
    setStatus("");
    setChoice("");
    setTitle("");
    setNote("");
  }

  function move(index: number, shift: number) {
    setDraft((cards) => {
      const other = index + shift;
      if (other < 0 || other >= cards.length) return cards;
      const next = [...cards];
      [next[index], next[other]] = [next[other], next[index]];
      return next;
    });
  }

  async function save() {
    setSaving(true);
    setStatus("");
    try {
      const response = await fetch("/api/admin/dashboard-cards", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(typeof error?.error === "string" ? error.error : "Could not save. Please try again.");
      }
      startTransition(() => router.refresh());
      setEditing(false);
      setStatus("Dashboard saved.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function cardTitle(card: DashboardCard) {
    return card.type === "note" ? card.title : card.type === "metric" ? metricTitles.get(card.id) : shortcutTitles.get(card.href);
  }

  return (
    <section className={styles.dashboardCards} aria-labelledby="dashboard-cards-title">
      <header className={styles.cardsHeader}>
        <div className={styles.sectionHeading}>
          <h2 id="dashboard-cards-title">My Dashboard Cards</h2>
          <p>Keep the numbers, shortcuts, and notes you use most in one place.</p>
        </div>
        {canEdit && !editing && <button type="button" disabled={busy} onClick={() => { setDraft(cards); setEditing(true); setStatus(""); setChoice(""); setTitle(""); setNote(""); }}>Customize cards</button>}
      </header>
      {status && <p role="status" className={styles.cardStatus}>{status}</p>}
      {editing ? (
        <div className={styles.cardEditor}>
          {draft.length ? <ol className={styles.cardEditList}>
            {draft.map((card, index) => {
              const label = cardTitle(card);
              return <li key={JSON.stringify(card)}>
                <strong>{label}</strong>
                <div>
                  <button type="button" aria-label={`Move ${label} up`} disabled={busy || index === 0} onClick={() => move(index, -1)}>↑</button>
                  <button type="button" aria-label={`Move ${label} down`} disabled={busy || index === draft.length - 1} onClick={() => move(index, 1)}>↓</button>
                  <button type="button" aria-label={`Remove ${label}`} disabled={busy} onClick={() => setDraft((list) => list.filter((_, i) => i !== index))}>Remove</button>
                </div>
              </li>;
            })}
          </ol> : <p className={styles.empty}>No cards selected.</p>}
          {draft.length < maxDashboardCards ? (
            <form onSubmit={addCard} className={styles.cardAdd}>
              <label>Card type
                <select value={kind} disabled={busy} onChange={(event) => { setKind(event.target.value as typeof kind); setChoice(""); }}>
                  <option value="metric">Live summary</option>
                  <option value="shortcut">Tool shortcut</option>
                  <option value="note">Personal note</option>
                </select>
              </label>
              {kind === "note" ? <>
                <label>Title<input value={title} maxLength={60} required onChange={(event) => setTitle(event.target.value)} disabled={busy} /></label>
                <label>Note<textarea value={note} maxLength={400} required onChange={(event) => setNote(event.target.value)} disabled={busy} /></label>
              </> : (
                <label>{kind === "metric" ? "Summary" : "Tool"}
                  <select value={choice || (kind === "metric" ? unusedMetrics[0] : unusedShortcuts[0]?.href) || ""} onChange={(event) => setChoice(event.target.value)} disabled={busy}>
                    {kind === "metric" ? (unusedMetrics.length ? unusedMetrics.map((id) => <option key={id} value={id}>{metricTitles.get(id)}</option>) : <option value="">No more summaries</option>)
                      : (unusedShortcuts.length ? unusedShortcuts.map(({ href, title }) => <option key={href} value={href}>{title}</option>) : <option value="">No more shortcuts</option>)}
                  </select>
                </label>
              )}
              <button type="submit" disabled={busy || (kind === "metric" && !unusedMetrics.length) || (kind === "shortcut" && !unusedShortcuts.length)}>Add card</button>
            </form>
          ) : <p className={styles.empty}>You’ve reached the 12-card limit. Remove a card to add another.</p>}
          <div className={styles.cardButtons}>
            <button type="button" disabled={busy} onClick={() => { void save(); }}>{saving ? "Saving…" : "Save cards"}</button>
            <button type="button" disabled={busy} onClick={() => { setEditing(false); setStatus(""); }}>Cancel</button>
          </div>
        </div>
      ) : cards.length ? (
        <div className={styles.cardsGrid}>
          {cards.map((card) => {
            const metric = card.type === "metric" ? metrics[card.id] : undefined;
            return <article key={JSON.stringify(card)} className={styles.dashboardCard}>
              <h3>{cardTitle(card)}</h3>
              {card.type === "note" && <p className={styles.cardNote}>{card.text}</p>}
              {metric?.stats?.length ? <dl className={styles.cardMetrics}>{metric.stats.map(({ label, value }) => (
                <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
              ))}</dl> : null}
              {metric?.unavailable && <p>Current totals are unavailable. Open the source to review.</p>}
              {metric?.detail && <p>{metric.detail}</p>}
              {metric ? <Link href={metric.href} prefetch={false}>{card.type === "metric" && card.id === "pending-invoices" ? "Review pending invoices" : "Open source"}</Link> : null}
              {card.type === "shortcut" && <Link href={card.href} prefetch={false}>Open tool</Link>}
            </article>;
          })}
        </div>
      ) : <p className={styles.empty}>No cards pinned. Choose Customize cards to add one.</p>}
    </section>
  );
}
