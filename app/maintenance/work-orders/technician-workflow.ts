import type { Prisma } from "@prisma/client";

export function validTechnicianCarryover(value: number | null) {
  return value !== null && Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647 ? value : null;
}

/** Persisted carryover wins over every value posted by a subsequent job form. */
export function technicianStartingMileage(value: FormDataEntryValue | null, carryover: number | null) {
  const sameDayMileage = validTechnicianCarryover(carryover);
  if (sameDayMileage !== null) return sameDayMileage;
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) return null;
  const mileage = Number(value);
  return Number.isSafeInteger(mileage) && mileage <= 2_147_483_647 ? mileage : null;
}

export function technicianAssignedJobs(userId: string, status: "OPEN" | "RESOLVED"): Prisma.MaintenanceRequestWhereInput {
  return {
    status,
    archivedAt: null,
    OR: [{ assignedMaintenanceUserId: userId }, { maintenanceAssignees: { some: { userId } } }],
  };
}

/** A compare-and-set keeps stale tabs and concurrent job completion from moving a closed job. */
export async function changeTechnicianStore(
  tx: Pick<Prisma.TransactionClient, "workOrder" | "auditLog">,
  input: { id: string; userId: string; from: string; to: string; allowed: ReadonlySet<string> },
) {
  if (!input.id || !input.from || !input.to || input.from === input.to || !input.allowed.has(input.to)) return false;
  const result = await tx.workOrder.updateMany({
    where: {
      id: input.id, createdByUserId: input.userId, locationId: input.from, status: "DRAFT", endTime: null,
    },
    data: { locationId: input.to, updatedByUserId: input.userId },
  });
  if (result.count !== 1) return false;
  await tx.auditLog.create({
    data: {
      actorUserId: input.userId,
      module: "work-orders", action: "CHANGE_STORE", entityType: "WorkOrder", entityId: input.id, workOrderId: input.id,
      message: "Technician changed the active work order store.",
      metadata: { fromLocationId: input.from, toLocationId: input.to },
    },
  });
  return true;
}
