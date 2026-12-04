import type { Prisma } from "@prisma/client";
import { buildInventorySearchConditions, parseInventoryItemSearch } from "./inventory-search";

const contains = (term: string) => ({ contains: term, mode: "insensitive" as const });

export function buildMaintenanceTicketSearchWhere(query: string): Prisma.PartsCheckoutTicketWhereInput {
  const q = query.trim().slice(0, 120);
  if (!q) return {};
  const terms = parseInventoryItemSearch(q);
  if (!terms.length) return { id: { in: [] } };
  const item = buildInventorySearchConditions(q);
  return { AND: terms.map((term, index) => ({
    OR: [
      { id: contains(term) }, { storeName: contains(term) }, { createdByName: contains(term) },
      { skuSnapshot: contains(term) }, { partNumberSnapshot: contains(term) },
      { nameSnapshot: contains(term) }, { item: { is: item[index] } },
    ],
  })) };
}

export function buildInventoryAlertSearchWhere(query: string): Prisma.InventoryAlertWhereInput {
  const q = query.trim().slice(0, 120);
  if (!q) return {};
  const terms = parseInventoryItemSearch(q);
  if (!terms.length) return { id: { in: [] } };
  const item = buildInventorySearchConditions(q);
  return { AND: terms.map((term, index) => ({
    OR: [
      { id: contains(term) }, { storeName: contains(term) }, { createdByName: contains(term) },
      { resolvedByName: contains(term) }, { note: contains(term) }, { checkoutId: contains(term) },
      { item: { is: item[index] } },
    ],
  })) };
}
