import type { Prisma } from "@prisma/client";

export const RECEIVING_QUEUE_PATH = "/admin/inventory-receiving";
export const RECEIVING_PAGE_SIZE = 75;
export type ReceivingPhase = "ARRIVED" | "ADDED_TO_INVENTORY";

type QueueQuery = Pick<Prisma.InventoryOrderFindManyArgs, "orderBy" | "skip" | "take"> & {
  where: Prisma.InventoryOrderWhereInput;
};
type QueueReader<T> = {
  count: (where: Prisma.InventoryOrderWhereInput) => Promise<number>;
  findMany: (query: QueueQuery) => Promise<T[]>;
};

export async function loadReceivingQueue<T>(
  reader: QueueReader<T>,
  filters: Prisma.InventoryOrderWhereInput,
  phase: ReceivingPhase,
  pageParam: string | undefined,
) {
  const where = { ...filters, status: phase };
  const total = await reader.count(where);
  const pageCount = Math.max(1, Math.ceil(total / RECEIVING_PAGE_SIZE));
  const parsed = pageParam && /^\d+$/.test(pageParam) ? Number(pageParam) : 1;
  const page = Number.isSafeInteger(parsed) && parsed >= 1 ? Math.min(parsed, pageCount) : 1;
  const orderBy: Prisma.InventoryOrderOrderByWithRelationInput[] = [
    phase === "ARRIVED"
      ? { arrivedAt: { sort: "desc", nulls: "last" } }
      : { addedToInventoryAt: { sort: "desc", nulls: "last" } },
    { id: "desc" },
  ];
  const rows = total > 0
    ? await reader.findMany({ where, orderBy, skip: (page - 1) * RECEIVING_PAGE_SIZE, take: RECEIVING_PAGE_SIZE })
    : [];
  return { rows, page, pageCount, total };
}

export function parseReceivedQuantity(value: FormDataEntryValue | null): number | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string") throw new Error("Enter a whole received quantity.");
  const input = value.trim();
  if (!input) return null;
  const quantity = /^\d+$/.test(input) ? Number(input) : NaN;
  if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new Error("Enter a positive whole received quantity.");
  return quantity;
}

/**
 * Acquire Item before InventoryOrder everywhere that changes an existing order.
 * The first read is only a routing hint; callers must re-read the order after
 * both locks. NO KEY UPDATE allows unrelated foreign-key checks to proceed.
 * Invoke only within the transaction that will update the order and stock.
 */
export async function lockInventoryOrderItem(
  tx: Pick<Prisma.TransactionClient, "$queryRaw" | "inventoryOrder">,
  id: string,
) {
  const route = await tx.inventoryOrder.findUnique({ where: { id }, select: { itemId: true } });
  if (!route) return null;

  const [item] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Item" WHERE "id" = ${route.itemId} FOR NO KEY UPDATE
  `;
  if (!item) throw new Error("Item not found");

  const [order] = await tx.$queryRaw<{ itemId: string }[]>`
    SELECT "itemId" FROM "InventoryOrder" WHERE "id" = ${id} FOR NO KEY UPDATE
  `;
  if (!order) return null;
  if (order.itemId !== route.itemId) throw new Error("The item changed. Refresh and try again.");
  return route.itemId;
}
