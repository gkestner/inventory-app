import { Permission, Role } from "@prisma/client";

import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import {
  ADMIN_VIEW_COMPANY_VEHICLES,
  ADMIN_VIEW_EQUIPMENT_TRACKING,
  ADMIN_VIEW_MAINTENANCE_REQUESTS,
  ADMIN_VIEW_PREVENTATIVE_MAINTENANCE,
  ADMIN_VIEW_REPORT_FLEET_TCO,
  ADMIN_VIEW_REPORT_NOTIFICATION_EFFECTIVENESS,
  ADMIN_VIEW_REPORT_PARTS_CONSUMPTION_COSTS,
  ADMIN_VIEW_REPORT_PERMISSION_COVERAGE,
  ADMIN_VIEW_REPORT_PM_COMPLIANCE,
  ADMIN_VIEW_REPORT_SLA_BREACHES,
  ADMIN_VIEW_REPORT_TECHNICIAN_WORKLOAD,
  ADMIN_VIEW_REPORT_TEMPERATURE_INCIDENTS,
  ADMIN_VIEW_TEMPERATURE_DASHBOARD,
  ADMIN_VIEW_SUPPLIERS,
} from "@/app/lib/permission-constants";

// Only office permissions open the Admin workspace. Technician vehicle
// capabilities are resource-specific and must never count as Admin entry.
export const ADMIN_ENTRY_PERMISSIONS: Permission[] = [
  Permission.ADMIN_VIEW_ITEMS,
  Permission.ADMIN_VIEW_USERS,
  ADMIN_VIEW_SUPPLIERS,
  Permission.ADMIN_VIEW_LOCATIONS,
  Permission.ADMIN_VIEW_WORK_ORDERS,
  Permission.ADMIN_VIEW_MAINTENANCE_TICKETS,
  ADMIN_VIEW_PREVENTATIVE_MAINTENANCE,
  ADMIN_VIEW_EQUIPMENT_TRACKING,
  ADMIN_VIEW_COMPANY_VEHICLES,
  ADMIN_VIEW_MAINTENANCE_REQUESTS,
  ADMIN_VIEW_TEMPERATURE_DASHBOARD,
  ADMIN_VIEW_REPORT_SLA_BREACHES,
  ADMIN_VIEW_REPORT_TECHNICIAN_WORKLOAD,
  ADMIN_VIEW_REPORT_TEMPERATURE_INCIDENTS,
  ADMIN_VIEW_REPORT_PM_COMPLIANCE,
  ADMIN_VIEW_REPORT_PARTS_CONSUMPTION_COSTS,
  ADMIN_VIEW_REPORT_FLEET_TCO,
  ADMIN_VIEW_REPORT_PERMISSION_COVERAGE,
  ADMIN_VIEW_REPORT_NOTIFICATION_EFFECTIVENESS,
];

export async function canAccessAdmin(session: unknown): Promise<boolean> {
  const role = (session as { user?: { role?: unknown } } | null)?.user?.role;
  if (role === Role.ADMIN || role === "ADMIN") return true;
  if (!session) return false;

  const perms = await loadUserPermissions(session);
  if (perms.allowAll) return true;
  return hasAnyPermission(perms, ADMIN_ENTRY_PERMISSIONS);
}
