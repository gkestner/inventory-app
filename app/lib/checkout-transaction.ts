import type { Prisma } from "@prisma/client";

/**
 * Serialize inventory operations for the same item, not the whole catalog.
 * The transaction must use Read Committed so reads after waiting for this lock
 * see the preceding checkout, return, or count. Run before reading stock,
 * item-version history or the remaining quantity available to return.
 */
export async function lockCheckoutInventoryItem(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  itemId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Item" WHERE id = ${itemId} FOR UPDATE`;
}
