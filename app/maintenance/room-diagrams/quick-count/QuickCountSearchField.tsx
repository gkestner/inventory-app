"use client";

import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { inventoryItemSearchMatches } from "@/app/lib/inventory-search";

type Item = { id: string; sku: string; name: string; labelNumber: number; partNumber: string | null; category: string | null };
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "defaultValue" | "value" | "onChange"> & { items: Item[]; defaultValue: string };

/** Keep the actual count/location inputs mounted while a technician searches. */
export default function QuickCountSearchField({ items, defaultValue, ...inputProps }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<{ initial: string; value: string } | null>(null);
  const value = typed?.initial === defaultValue ? typed.value : defaultValue;
  useEffect(() => {
    const root = inputRef.current?.closest("[data-quick-count-search]");
    if (!root) return;
    const byId = new Map(items.map((item) => [item.id, item]));
    const q = value.trim();
    let matches = 0;
    for (const row of root.querySelectorAll<HTMLTableRowElement>("[data-quick-count-item]")) {
      const item = byId.get(row.dataset.quickCountItem ?? "");
      row.hidden = !!item && !inventoryItemSearchMatches(item, q);
      if (item && !row.hidden) matches++;
      for (const field of row.querySelectorAll<HTMLInputElement>('input[name="returnTo"]')) {
        const target = new URL(field.value, window.location.href);
        if (target.origin !== window.location.origin || target.pathname !== window.location.pathname) continue;
        if (q) target.searchParams.set("q", q); else target.searchParams.delete("q");
        field.value = target.pathname + target.search + target.hash;
      }
    }
    const noMatches = root.querySelector<HTMLElement>("[data-quick-count-no-match]");
    if (noMatches) noMatches.hidden = !q || matches > 0;
  }, [items, value]);

  useEffect(() => {
    const form = inputRef.current?.form;
    const clear = form?.querySelector("[data-quick-count-clear]");
    const submit = (event: Event) => event.preventDefault();
    const reset = (event: Event) => {
      event.preventDefault();
      setTyped({ initial: defaultValue, value: "" });
      inputRef.current?.focus();
    };
    form?.addEventListener("submit", submit);
    clear?.addEventListener("click", reset);
    return () => { form?.removeEventListener("submit", submit); clear?.removeEventListener("click", reset); };
  }, [defaultValue]);

  return <input {...inputProps} ref={inputRef} name="q" type="search" maxLength={120} value={value}
    onChange={(event) => setTyped({ initial: defaultValue, value: event.currentTarget.value })}
    aria-label="Filter parts in this bin" />;
}
