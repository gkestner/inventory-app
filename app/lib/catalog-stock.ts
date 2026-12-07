export type CatalogStockFilter = "all" | "out" | "low";

export function catalogStockFilter(value?: string): CatalogStockFilter {
  return value === "out" || value === "low" ? value : "all";
}

export function catalogStockState({ active, onHandQty, minQty }: {
  active: boolean;
  onHandQty?: number;
  minQty?: number;
}) {
  if (!active) return { tone: "neutral", label: "Archived" } as const;
  if (typeof onHandQty !== "number") return { tone: "neutral", label: "Count unavailable" } as const;
  if (onHandQty < 0) return { tone: "danger", label: "Check count" } as const;
  if (onHandQty === 0) return { tone: "danger", label: "Out of stock" } as const;
  if (typeof minQty === "number" && onHandQty < minQty) return { tone: "warning", label: "Below minimum" } as const;
  return { tone: "success", label: "In stock" } as const;
}

export function matchesCatalogStock(item: { active: boolean; onHandQty: number; minQty: number }, filter: CatalogStockFilter) {
  if (filter === "all") return true;
  if (!item.active) return false;
  return filter === "out" ? item.onHandQty <= 0 : item.onHandQty > 0 && item.onHandQty < item.minQty;
}
