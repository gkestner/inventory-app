import type { Prisma } from "@prisma/client";
import { buildInventorySearchConditions, parseInventoryItemSearch } from "./inventory-search";

export function buildCheckoutSearchWhere(query: string, currentItemFields = false): Prisma.PartsCheckoutTicketWhereInput {
  const terms = parseInventoryItemSearch(query);
  if (!terms.length) return query.trim() ? { AND: [{ id: { in: [] } }] } : {};

  return {
    AND: terms.map((term) => {
      const contains = { contains: term, mode: "insensitive" as const };
      const currentItem = buildInventorySearchConditions(term, {
        fields: currentItemFields ? ["sku", "name", "partNumber"] : [],
        includeVendor: false,
      }).filter((clause) => clause.OR?.length);
      return {
        OR: [
          ...currentItem.map((item) => ({ item })),
          { id: contains },
          { skuSnapshot: contains },
          { partNumberSnapshot: contains },
          { nameSnapshot: contains },
          { storeName: contains },
          { createdByName: contains },
          { note: contains },
          { voidNote: contains },
        ],
      };
    }),
  };
}

export function buildCheckoutStoreScope(
  allowAll: boolean, allowedStoreIds: string[], selectedStoreId: string,
): Prisma.PartsCheckoutTicketWhereInput {
  if (allowAll) return selectedStoreId ? { storeId: selectedStoreId } : {};
  const inScope = selectedStoreId ? allowedStoreIds.filter((id) => id === selectedStoreId) : allowedStoreIds;
  return { storeId: { in: inScope } };
}
