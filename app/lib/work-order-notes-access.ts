import { Permission } from "@prisma/client";
import type { LoadedPermissions } from "./permissions";

export function canSaveWorkOrderNotes(input: {
  actorUserId: string;
  ownerUserId: string;
  status: string;
  endTime: Date | null;
  mode: "edit" | "complete" | "admin";
  permissions: LoadedPermissions;
  adminAccess: boolean;
}): boolean {
  if (input.permissions.allowAll || (input.mode === "admin" && input.adminAccess)) return true;
  if (input.actorUserId !== input.ownerUserId) return false;
  if (input.mode === "complete") {
    return input.status === "DRAFT" && input.endTime === null && input.permissions.permissions.has(Permission.SUBMIT_OWN_WORK_ORDERS);
  }
  return input.mode === "edit" && (input.status === "DRAFT" || input.status === "SUBMITTED") &&
    input.permissions.permissions.has(Permission.UPDATE_OWN_WORK_ORDERS);
}
