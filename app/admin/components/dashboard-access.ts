import { Permission } from "@prisma/client";
import type { LoadedPermissions } from "@/app/lib/permissions";
import { attentionPermissions, permitsTool } from "./admin-tool-catalog";
import type { MetricId } from "./dashboard-cards";

export function dashboardMetricPermissions(perms: Pick<LoadedPermissions, "allowAll" | "permissions">) {
  const grants: Record<MetricId, readonly Permission[]> = {
    "pending-invoices": [Permission.ADMIN_EDIT_ITEMS],
    "maintenance-requests": attentionPermissions.requests,
    "work-order-review": attentionPermissions.workOrders,
    "parts-to-order": attentionPermissions.inventory,
    "parts-receiving": attentionPermissions.inventory,
    "inventory-alerts": attentionPermissions.inventory,
    "parts-tickets": attentionPermissions.tickets,
  };
  return new Set((Object.keys(grants) as MetricId[]).filter((id) => permitsTool(perms, grants[id])));
}
