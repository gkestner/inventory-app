"use client";

import { useState } from "react";
import Link from "next/link";
import styles from "./accounting.module.css";

export type AccountingWorkOrder = {
  id: string;
  label: string;
  store: string;
  date: string;
  status: string;
};

export function workOrderPrintHref(ids: readonly string[]) {
  return `/admin/work-orders/print?${new URLSearchParams({ ids: ids.join(",") }).toString()}`;
}

export default function WorkOrderSelection({ rows }: { rows: AccountingWorkOrder[] }) {
  const [selected, setSelected] = useState<string[]>([]);
  const visibleSelected = rows.filter(({ id }) => selected.includes(id)).map(({ id }) => id);

  if (rows.length === 0) return <p className={styles.muted}>No work orders match these filters.</p>;

  return (
    <div className={styles.results}>
      <ul className={styles.workOrders} aria-label="Work order results">
        {rows.map(({ id, label, store, date, status }) => (
          <li key={id} className={styles.workOrder}>
            <label className={styles.check}>
              <input
                type="checkbox"
                aria-label={`Select ${label} at ${store}`}
                checked={selected.includes(id)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setSelected((ids) => checked ? [...ids, id] : ids.filter((selectedId) => selectedId !== id));
                }}
              />
            </label>
            <div className={styles.orderText}>
              <strong>{label}</strong>
              <span>{[store, date, status].filter(Boolean).join(" · ")}</span>
            </div>
            <div className={styles.rowActions}>
              <Link className={`${styles.button} ${styles.outlineAccent}`} href={`/admin/work-orders/${encodeURIComponent(id)}`} aria-label={`View ${label} at ${store}`}>
                View
              </Link>
              <a className={styles.button} href={workOrderPrintHref([id])} aria-label={`Print ${label} at ${store}`}>
                Print
              </a>
            </div>
          </li>
        ))}
      </ul>
      <div className={styles.selectionActions}>
        {visibleSelected.length ? (
          <a className={styles.button} href={workOrderPrintHref(visibleSelected)}>Print Selected</a>
        ) : (
          <button className={styles.button} type="button" disabled>Print Selected</button>
        )}
        <span className={styles.muted} role="status">{visibleSelected.length} selected</span>
      </div>
    </div>
  );
}
