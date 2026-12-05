import { createHash } from "node:crypto";

export function inventoryQueueScope(user?: { id?: string | null; email?: string | null } | null) {
  const subject = user?.id?.trim() || user?.email?.trim().toLowerCase();
  if (!subject) return undefined;
  return createHash("sha256").update("success-plus-inventory-queue:" + subject).digest("hex").slice(0, 24);
}
