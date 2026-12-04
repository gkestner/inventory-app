"use client";

import LiveInventorySearchField from "@/app/components/LiveInventorySearchField";
import type { CSSProperties, FormEvent } from "react";
import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";

import ItemPicker from "./ItemPicker";

type ItemLite = {
  id: string;
  labelNumber?: number | null;
  sku: string;
  partNumber: string | null;
  name: string;
  category?: string | null;
  manufacturer?: string | null;
  orderFrom?: string | null;
};

type UserOption = {
  id: string;
  name: string;
  role: string;
};

type LocationOption = {
  id: string;
  name: string;
};

type Props = {
  items: ItemLite[];
  users: UserOption[];
  locations: LocationOption[];
  phases: string[];
  defaultPerPage: number;
  values: {
    q: string;
    showAdded: string;
    phase: string;
    itemId: string;
    supplier: string;
    forUserId: string;
    forStoreId: string;
    from: string;
    to: string;
    perPage: number;
  };
  summary: {
    orders: number;
    total: number;
    page: number;
    pageCount: number;
  };
};

function phaseLabel(phase: string): string {
  if (phase === "ORDERED") return "ORDERED";
  if (phase === "ARRIVED") return "ARRIVED";
  return "ADDED TO INVENTORY";
}

function hasActiveFilters(values: Props["values"], defaultPerPage: number): boolean {
  return Boolean(
    values.q ||
      values.phase ||
      values.itemId ||
      values.supplier ||
      values.forUserId ||
      values.forStoreId ||
      values.from ||
      values.to ||
      values.perPage !== defaultPerPage
  );
}
function buildSearchParams(values: Props["values"], defaultPerPage: number): URLSearchParams {
  const nextSearch = new URLSearchParams();

  for (const [key, rawValue] of Object.entries(values)) {
    const value = String(rawValue).trim();
    if (value && !(key === "perPage" && value === String(defaultPerPage))) {
      nextSearch.set(key, value);
    }
  }

  nextSearch.set("page", "1");
  return nextSearch;
}

export default function SearchFilters({ items, users, locations, phases, defaultPerPage, values, summary }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [isPending, startTransition] = useTransition();
  const [isClearing, startClearTransition] = useTransition();
  const [clearRevision, setClearRevision] = useState(0);
  const [isOpen, setIsOpen] = useState(() => hasActiveFilters(values, defaultPerPage));

  useEffect(() => {
    if (hasActiveFilters(values, defaultPerPage)) setIsOpen(true);
  }, [defaultPerPage, values]);

  const border = "1px solid rgba(128,128,128,0.25)";
  const surface = "var(--background)";
  const fg = "var(--foreground)";

  const controlLabel: CSSProperties = { display: "grid", gap: 6, fontSize: 12, opacity: 0.9, fontWeight: 900 };
  const controlBase: CSSProperties = {
    width: "100%",
    boxSizing: "border-box",
    padding: "10px 12px",
    borderRadius: 12,
    border,
    background: surface,
    color: fg,
    outline: "none",
    fontSize: 14,
    minWidth: 0,
  };
  const btn: CSSProperties = {
    padding: "10px 14px",
    borderRadius: 12,
    border,
    background: surface,
    color: fg,
    fontWeight: 900,
    cursor: isPending ? "progress" : "pointer",
    lineHeight: 1,
    whiteSpace: "nowrap",
  };
  const wrapRow: CSSProperties = {
    display: "flex",
    flexWrap: "wrap",
    gap: 10,
    alignItems: "end",
    width: "100%",
    minWidth: 0,
  };
  const flexItem = (basis: number, grow = 1): CSSProperties => ({
    flex: `${grow} 1 ${basis}px`,
    minWidth: 0,
  });

  function navigate(nextSearch: URLSearchParams) {
    const qs = nextSearch.toString();
    const nextUrl = qs ? `${pathname}?${qs}` : pathname;
    startTransition(() => {
      router.replace(nextUrl, { scroll: false });
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const formData = new FormData(event.currentTarget);
    const submitValues: Props["values"] = {
      q: String(formData.get("q") ?? "").trim(),
      showAdded: values.showAdded,
      phase: String(formData.get("phase") ?? "").trim(),
      itemId: String(formData.get("itemId") ?? "").trim(),
      supplier: String(formData.get("supplier") ?? "").trim(),
      forUserId: String(formData.get("forUserId") ?? "").trim(),
      forStoreId: String(formData.get("forStoreId") ?? "").trim(),
      from: String(formData.get("from") ?? "").trim(),
      to: String(formData.get("to") ?? "").trim(),
      perPage: Number(formData.get("perPage") ?? values.perPage) || defaultPerPage,
    };

    setIsOpen(true);
    navigate(buildSearchParams(submitValues, defaultPerPage));
  }

  function handleClear() {
    setIsOpen(false);
    setClearRevision((revision) => revision + 1);
    startClearTransition(() => {
      router.replace(pathname, { scroll: false });
    });
  }

  return (
    <details open={isOpen} onToggle={(event) => setIsOpen(event.currentTarget.open)} style={{ marginTop: 14 }}>
      <summary
        style={{
          cursor: "pointer",
          userSelect: "none",
          fontWeight: 900,
          padding: 12,
          border,
          borderRadius: 14,
          background: surface,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <span>Search & Filters</span>
        <span style={{ fontSize: 12, opacity: 0.75 }}>{isPending ? "Updating..." : "Click to expand"}</span>
      </summary>

      <div style={{ marginTop: 10, border, borderRadius: 14, background: surface, padding: 12 }}>
        <div style={{ fontWeight: 900, marginBottom: 8, fontSize: 14 }}>Search & Filters</div>

        <form method="get" onSubmit={handleSubmit} style={{ display: "grid", gap: 10 }}>
          <input type="hidden" name="showAdded" value={values.showAdded} />
          <div style={wrapRow}>
            <label style={{ ...controlLabel, ...flexItem(240, 2) }}>
              Search
              <LiveInventorySearchField
                key={clearRevision}
                name="q"
                defaultValue={isClearing ? "" : values.q}
                resetParams={["page"]}
                placeholder="Search item #, ID, SKU, part #, name, category, supplier, mfg, order from..."
                style={controlBase}
              />
            </label>

            <label style={{ ...controlLabel, ...flexItem(170, 0) }}>
              Phase
              <select name="phase" defaultValue={values.phase} style={controlBase}>
                <option value="">All</option>
                {phases.map((phase) => (
                  <option key={phase} value={phase}>
                    {phaseLabel(phase)}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ ...controlLabel, ...flexItem(320, 2) }}>
              Item
              <div style={{ marginTop: 2 }}>
                <ItemPicker
                  name="itemId"
                  items={items}
                  defaultId={values.itemId}
                  placeholder="Search item (#, sku, part #, name...)"
                />
              </div>
            </label>

            <label style={{ ...controlLabel, ...flexItem(220, 1) }}>
              Supplier
              <input
                name="supplier"
                defaultValue={values.supplier}
                placeholder="Supplier..."
                style={controlBase}
              />
            </label>

            <label style={{ ...controlLabel, ...flexItem(220, 1) }}>
              For Tech
              <select name="forUserId" defaultValue={values.forUserId} style={controlBase}>
                <option value="">All</option>
                {users.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.name} ({user.role})
                  </option>
                ))}
              </select>
            </label>

            <label style={{ ...controlLabel, ...flexItem(220, 1) }}>
              For Store
              <select name="forStoreId" defaultValue={values.forStoreId} style={controlBase}>
                <option value="">All</option>
                {locations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div style={wrapRow}>
            <label style={{ ...controlLabel, ...flexItem(150, 0) }}>
              From
              <input type="date" name="from" defaultValue={values.from} style={controlBase} />
            </label>

            <label style={{ ...controlLabel, ...flexItem(150, 0) }}>
              To
              <input type="date" name="to" defaultValue={values.to} style={controlBase} />
            </label>

            <label style={{ ...controlLabel, ...flexItem(130, 0) }}>
              Per page
              <select name="perPage" defaultValue={String(values.perPage)} style={controlBase}>
                {[10, 25, 50, 100].map((n) => (
                  <option key={n} value={String(n)}>
                    {n}
                  </option>
                ))}
              </select>
            </label>

            <div style={{ ...flexItem(260, 1), display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button type="submit" style={btn} disabled={isPending || isClearing}>
                Apply
              </button>
              <button type="button" onClick={handleClear} style={btn} disabled={isPending || isClearing}>
                Clear
              </button>
            </div>
          </div>

          <div style={{ fontSize: 12, opacity: 0.8 }}>
            Showing <b>{summary.orders}</b> of <b>{summary.total}</b> results • Page <b>{summary.page}</b> / <b>{summary.pageCount}</b>
          </div>
        </form>
      </div>
    </details>
  );
}