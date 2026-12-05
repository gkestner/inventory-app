import { InventoryAlertType, Prisma } from "@prisma/client";

const techRequest = InventoryAlertType.TECH_REQUEST_ORDER;
type BacklogScope = { filters: Prisma.InventoryAlertWhereInput; cutoff: Date };
type BacklogActor = { id: string | null; name: string };

export function openInventoryAlertBacklog({ filters, cutoff }: BacklogScope): Prisma.InventoryAlertWhereInput {
  return { AND: [filters, { resolvedAt: null, createdAt: { lte: cutoff } }] };
}

export function readInventoryAlertBacklogApproval(form: FormData) {
  if (form.get("confirmBacklog") !== "yes") throw new Error("Confirm that you want to resolve the matching alert backlog.");
  const includeTechRequests = form.get("includeTechRequests") === "yes";
  const technicianNote = String(form.get("technicianNote") ?? "").trim();
  if (includeTechRequests && !technicianNote) throw new Error("Enter a note to resolve technician reorder requests.");
  if (includeTechRequests && technicianNote.length > 300) throw new Error("Keep the resolution note to 300 characters.");
  return { includeTechRequests, technicianNote };
}

export async function resolveInventoryAlertBacklog(
  db: Pick<Prisma.TransactionClient, "inventoryAlert" | "$executeRaw">,
  { filters, cutoff, actor, includeTechRequests, technicianNote, resolvedAt }: BacklogScope & {
    actor: BacklogActor; includeTechRequests: boolean; technicianNote: string; resolvedAt: Date;
  },
): Promise<{ stock: number; requests: number }> {
  if (includeTechRequests && (!technicianNote.trim() || technicianNote.length > 300)) throw new Error("A valid resolution note is required for technician reorder requests.");
  const scope = openInventoryAlertBacklog({ filters, cutoff });
  const { count: stock } = await db.inventoryAlert.updateMany({
    where: { AND: [scope, { type: { not: techRequest } }] },
    data: { resolvedAt, resolvedByUserId: actor.id, resolvedByName: actor.name },
  });
  let requests = 0;
  if (includeTechRequests) {
    const match = await db.inventoryAlert.findMany({
      where: { AND: [scope, { type: techRequest }] }, select: { id: true },
    });
    const stamp = `[RESOLVED ${resolvedAt.toISOString().slice(0, 19).replace("T", " ")} by ${actor.name}] ${technicianNote}`;
    for (let i = 0; i < match.length; i += 500) {
      // Preserve the current note at write time and skip concurrently resolved requests.
      const ids = match.slice(i, i + 500).map(({ id }) => id);
      requests += await db.$executeRaw(Prisma.sql`
        UPDATE "InventoryAlert"
        SET "resolvedAt" = ${resolvedAt}, "resolvedByUserId" = ${actor.id},
          "resolvedByName" = ${actor.name},
          "note" = CASE WHEN COALESCE("note", '') = '' THEN ${stamp}
            ELSE "note" || E'\\n' || ${stamp} END
        WHERE "id" IN (${Prisma.join(ids)})
          AND "type" = 'TECH_REQUEST_ORDER'::"InventoryAlertType"
          AND "resolvedAt" IS NULL AND "createdAt" <= ${cutoff}
      `);
    }
  }
  return { stock, requests };
}
