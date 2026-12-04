import { Permission } from "@prisma/client";
import type { LoadedPermissions } from "@/app/lib/permissions";

/** Match the permissions of the existing accounting tools and print route. */
export function accountingCapabilities(perms: Pick<LoadedPermissions, "allowAll" | "permissions">) {
  const any = (...permissions: Permission[]) =>
    perms.allowAll || permissions.some((permission) => perms.permissions.has(permission));

  const workOrders = any(Permission.ADMIN_VIEW_WORK_ORDERS, Permission.ADMIN_EDIT_WORK_ORDERS);
  const invoices = any(Permission.ADMIN_EDIT_ITEMS);
  const reports = any(Permission.ADMIN_VIEW_ITEMS, Permission.ADMIN_EDIT_ITEMS);

  return { workOrders, invoices, reports, canOpen: workOrders || invoices || reports };
}
