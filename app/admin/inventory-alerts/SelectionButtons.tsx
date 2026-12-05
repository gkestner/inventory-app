"use client";

import { useSyncExternalStore } from "react";

const SELECTOR = 'input[type="checkbox"][name="alertIds"][form="bulkResolveAlertsForm"]';
const selectionEvent = "inventory-alert-selection";
const available = () => Array.from(document.querySelectorAll<HTMLInputElement>(SELECTOR)).filter((input) => !input.disabled);
const selectedCount = () => available().filter((item) => item.checked).length;
const initialCount = () => 0;

function subscribe(callback: () => void) {
  function change(event: Event) {
    if (event.target instanceof HTMLInputElement && event.target.matches(SELECTOR)) callback();
  }
  document.addEventListener("change", change);
  window.addEventListener(selectionEvent, callback);
  window.addEventListener("pageshow", callback);
  return () => {
    document.removeEventListener("change", change);
    window.removeEventListener(selectionEvent, callback);
    window.removeEventListener("pageshow", callback);
  };
}

function setChecked(checked: boolean) {
  available().forEach((node) => { node.checked = checked; });
  window.dispatchEvent(new Event(selectionEvent));
}

export default function SelectionButtons() {
  const selected = useSyncExternalStore(subscribe, selectedCount, initialCount);
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <button type="button" onClick={() => setChecked(true)}>Select all on this page</button>
      <button type="button" onClick={() => setChecked(false)}>Clear selection</button>
      <span role="status" aria-live="polite">{selected} selected on this page</span>
    </div>
  );
}
