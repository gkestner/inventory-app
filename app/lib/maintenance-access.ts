import { Permission } from "@prisma/client";
import { canViewMaintenanceInventory } from "@/app/lib/maintenance-inventory";
import type { LoadedPermissions } from "@/app/lib/permissions";
import {
  ADMIN_VIEW_TEMPERATURE_DASHBOARD, CREATE_RECEIPTS, CREATE_WORK_ORDERS_FOR_OTHERS,
  VIEW_COMPANY_VEHICLE_LOG, VIEW_EQUIPMENT_TRACKING, VIEW_MAINTENANCE_REQUESTS,
  VIEW_PREVENTATIVE_MAINTENANCE, VIEW_RECEIPTS, VIEW_TEMPERATURE_DASHBOARD,
} from "@/app/lib/permission-constants";

export function canOpenMaintenanceHub(perms: LoadedPermissions): boolean {
  return perms.allowAll || canViewMaintenanceInventory(perms) || [
    Permission.VIEW_ROOM_DIAGRAMS,
    Permission.EDIT_QUICK_COUNT,
    Permission.VIEW_WORK_ORDERS,
    Permission.CREATE_WORK_ORDERS,
    CREATE_WORK_ORDERS_FOR_OTHERS,
    Permission.UPDATE_OWN_WORK_ORDERS,
    Permission.SUBMIT_OWN_WORK_ORDERS,
    Permission.VIEW_LIVE_ORDERS,
    VIEW_PREVENTATIVE_MAINTENANCE,
    VIEW_EQUIPMENT_TRACKING,
    VIEW_COMPANY_VEHICLE_LOG,
    VIEW_MAINTENANCE_REQUESTS,
    VIEW_TEMPERATURE_DASHBOARD,
    ADMIN_VIEW_TEMPERATURE_DASHBOARD,
    VIEW_RECEIPTS,
    CREATE_RECEIPTS,
  ].some((permission) => perms.permissions.has(permission));
}
