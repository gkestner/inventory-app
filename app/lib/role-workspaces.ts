import { Permission, Role } from "@prisma/client";
import { ADMIN_ENTRY_PERMISSIONS } from "@/app/lib/admin-access";
import { hasAnyPermission, type LoadedPermissions } from "@/app/lib/permissions";
import {
  ADMIN_EDIT_SUPPLIERS,
  ADMIN_VIEW_SUPPLIERS,
  VIEW_MAINTENANCE_REQUESTS,
  VIEW_PREVENTATIVE_MAINTENANCE,
  VIEW_TEMPERATURE_DASHBOARD,
} from "@/app/lib/permission-constants";

export type RoleHomeAction = {
  label: string;
  href: string;
  detail: string;
  primary?: boolean;
  icon: "list" | "box" | "clock" | "truck" | "tools" | "shield" | "temperature";
};

export function getOfficeActions(perms: LoadedPermissions): RoleHomeAction[] {
  // The destination pages also sit behind the existing /admin layout.
  if (perms.role !== Role.ADMIN && !hasAnyPermission(perms, ADMIN_ENTRY_PERMISSIONS)) return [];

  const actions: RoleHomeAction[] = [];
  if (hasAnyPermission(perms, [Permission.ADMIN_VIEW_ITEMS, Permission.ADMIN_EDIT_ITEMS])) {
    actions.push(
      { label: "Inventory Queue", href: "/admin/reports/needs-ordering", detail: "Needs Ordering, arrived parts, and alerts in one place.", icon: "list", primary: true },
      { label: "Receive Inventory", href: "/admin/inventory-receiving", detail: hasAnyPermission(perms, [Permission.ADMIN_EDIT_ITEMS]) ? "Check arriving parts against orders and update stock." : "View arrivals and their receiving status.", icon: "box" },
      { label: "Order History", href: "/admin/inventory-orders", detail: "Look up earlier orders and track open orders.", icon: "clock" },
    );
  }
  if (hasAnyPermission(perms, [ADMIN_VIEW_SUPPLIERS, ADMIN_EDIT_SUPPLIERS])) {
    actions.push({ label: "Suppliers", href: "/admin/suppliers", detail: "Find vendor details and supplier records.", icon: "truck" });
  }
  return actions;
}

export function getStoreActions(perms: LoadedPermissions): RoleHomeAction[] {
  const actions: RoleHomeAction[] = [];
  // The request page keeps its existing actor-specific scope, including the
  // running log for accounts already allowed to administer the app.
  const hasRunningLog = perms.role === Role.ADMIN || hasAnyPermission(perms, ADMIN_ENTRY_PERMISSIONS);
  if (hasAnyPermission(perms, [VIEW_MAINTENANCE_REQUESTS])) {
    actions.push(
      { label: "Request Maintenance", href: "/maintenance-requests#request-maintenance", detail: "Report a repair and send it to the assigned team.", icon: "tools", primary: true },
      { label: hasRunningLog ? "Request Log" : "My Requests", href: "/maintenance-requests#maintenance-request-log", detail: "Check the status and follow-up on maintenance requests.", icon: "clock" },
    );
  }
  if (getStoreComplianceActions(perms).length > 0) {
    actions.push({ label: "Store Compliance", href: "/store/compliance", detail: "Open assigned checklists and temperature tools.", icon: "shield" });
  }
  return actions;
}

export function getStoreComplianceActions(perms: LoadedPermissions): RoleHomeAction[] {
  const actions: RoleHomeAction[] = [];
  if (hasAnyPermission(perms, [VIEW_PREVENTATIVE_MAINTENANCE])) {
    actions.push({ label: "Assigned PM Checklists", href: "/maintenance/preventative-maintenance", detail: "Open preventive maintenance checklists for assigned stores.", icon: "shield" });
  }
  if (hasAnyPermission(perms, [VIEW_TEMPERATURE_DASHBOARD])) {
    actions.push({ label: "Assigned Temperature Alerts", href: "/maintenance/temperature-dashboard", detail: "See temperature alerts and sensors assigned to you.", icon: "temperature" });
  }
  return actions;
}
