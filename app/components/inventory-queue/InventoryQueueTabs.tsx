"use client";

import Link from "next/link";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { inventoryQueueHref, queueTabs, readInventoryQueueViews, rememberInventoryQueueVisit, type InventoryQueueTab } from "./queue-filters";

const queueEvent = "success-plus-inventory-queue-view";
const empty = () => "{}";
function subscribe(callback: () => void) {
  window.addEventListener(queueEvent, callback);
  return () => window.removeEventListener(queueEvent, callback);
}

export default function InventoryQueueTabs({ current, scope, currentFilters, search }: {
  current: InventoryQueueTab;
  scope?: string;
  currentFilters: string;
  search?: string;
}) {
  const snapshot = useCallback(() => {
    try {
      return scope ? JSON.stringify(readInventoryQueueViews(window.sessionStorage, scope)) : empty();
    } catch {
      return empty();
    }
  }, [scope]);
  const filters = JSON.parse(useSyncExternalStore(subscribe, snapshot, empty)) as Partial<Record<InventoryQueueTab, string>>;
  useEffect(() => {
    try {
      if (scope) {
        rememberInventoryQueueVisit(window.sessionStorage, scope, current, currentFilters);
        window.dispatchEvent(new Event(queueEvent));
      }
    } catch {
      // Ephemeral view preferences should never block navigation.
    }
  }, [scope, current, currentFilters]);

  return (
    <nav className="inventory-queue-tabs" aria-label="Inventory queue">
      <span className="inventory-queue-caption">Inventory Queue</span>
      <div className="inventory-queue-links">
        {queueTabs.map(({ id, label }) => id === current ? (
          <span key={id} aria-current="page">{label}</span>
        ) : (
          <Link key={id} prefetch={false} href={inventoryQueueHref(id, filters[id], search)}>{label}</Link>
        ))}
      </div>
    </nav>
  );
}
