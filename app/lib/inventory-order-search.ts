import type { Prisma } from "@prisma/client";
import { buildInventorySearchConditions, parseInventoryItemSearch } from "./inventory-search";

export function buildOrderSearchWhere(query: string): Prisma.InventoryOrderWhereInput {
  const terms = parseInventoryItemSearch(query);
  if (!terms.length) return query.trim() ? { id: { in: [] } } : {};

  return {
    AND: terms.map((term) => {
      const contains = { contains: term, mode: "insensitive" as const };
      return {
        OR: [
          ...buildInventorySearchConditions(term, {
            fields: ["id", "sku", "partNumber", "name", "category", "manufacturer", "orderFrom"],
            includeVendor: false,
          }).map((item) => ({ item })),
          { id: contains },
          { note: contains },
          { supplierName: contains },
          { supplierPartNumber: contains },
          { forStore: { name: contains } },
          { forUser: { name: contains } },
          { createdByUser: { name: contains } },
          { createdByUser: { email: contains } },
        ],
      };
    }),
  };
}
