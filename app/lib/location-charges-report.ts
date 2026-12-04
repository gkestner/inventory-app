import { InvoiceStatus, Prisma } from "@prisma/client";
import { parseInventoryItemSearch } from "@/app/lib/inventory-search";
import { reportDateRange } from "@/app/lib/report-date-range";

export type LocationChargesFilters = {
  locationId?: string;
  from?: string;
  to?: string;
  q?: string;
  status?: string;
};

export function locationChargesQuery(input: LocationChargesFilters) {
  const locationId = String(input.locationId ?? "").trim();
  const fromRaw = String(input.from ?? "").trim();
  const toRaw = String(input.to ?? "").trim();
  const { from, toExclusive, error: dateError } = reportDateRange(fromRaw, toRaw);
  const q = String(input.q ?? "").trim().slice(0, 120);
  const itemTerms = parseInventoryItemSearch(q);
  const statusRaw = String(input.status ?? "active");
  const status = ["active", "all", "DRAFT", "ISSUED", "PAID", "VOIDED"].includes(statusRaw) ? statusRaw : "active";
  const where: Prisma.InvoiceLineWhereInput = {
    ...(locationId || status !== "all" ? {
      invoice: {
        ...(locationId ? { storeId: locationId } : {}),
        ...(status === "all" ? {} : { status: status === "active" ? { not: InvoiceStatus.VOIDED } : status as InvoiceStatus }),
      },
    } : {}),
    ...(from || toExclusive ? { submittedAt: { ...(from ? { gte: from } : {}), ...(toExclusive ? { lt: toExclusive } : {}) } } : {}),
    ...(q ? {
      AND: itemTerms.map((term) => {
        const contains = { contains: term, mode: "insensitive" as const };
        return { OR: [
          { sku: contains }, { partNumber: contains }, { name: contains },
          { invoice: { id: contains } }, { invoice: { storeName: contains } },
        ] };
      }),
      ...(!itemTerms.length ? { id: { in: [] } } : {}),
    } : {}),
  };
  return { locationId, fromRaw, toRaw, q, status, dateError, where };
}
