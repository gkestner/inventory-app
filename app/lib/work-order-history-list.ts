import type { Prisma } from "@prisma/client";

export const workOrderHistoryPageSize = 25;
export const workOrderHistoryOrder: Prisma.WorkOrderOrderByWithRelationInput[] = [
  { createdAt: "desc" },
  { id: "desc" },
];

type HistoryAnchor = { id: string; createdAt: Date };

export function parseWorkOrderHistoryAnchor(value: string | string[] | undefined): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value) ? value : null;
}

export function workOrderHistoryWhere(ownerId: string, olderThan?: HistoryAnchor | null): Prisma.WorkOrderWhereInput {
  return olderThan
    ? {
        createdByUserId: ownerId,
        OR: [
          { createdAt: { lt: olderThan.createdAt } },
          { createdAt: olderThan.createdAt, id: { lt: olderThan.id } },
        ],
      }
    : { createdByUserId: ownerId };
}

export function workOrderHistoryHref(olderThan?: string | null): string {
  const path = "/maintenance/work-orders";
  return olderThan ? path + "?olderThan=" + encodeURIComponent(olderThan) + "#work-order-history" : path + "#work-order-history";
}

export function canKeepOrAssignWorkOrderLocation(current: string, selected: string, assignable: ReadonlySet<string>): boolean {
  return !!selected && (selected === current || assignable.has(selected));
}
