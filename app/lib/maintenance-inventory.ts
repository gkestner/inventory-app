import { Permission, type Prisma } from "@prisma/client";
import { buildInventorySearchConditions, inventoryParam } from "./inventory-search";
import type { LoadedPermissions } from "./permissions";

export const maintenanceInventoryPath = "/maintenance/inventory";
export const maintenanceInventoryPageSize = 24;

export function canOpenOfficeInventory(perms: LoadedPermissions): boolean {
  return perms.allowAll || [
    Permission.ADMIN_VIEW_ITEMS,
    Permission.ADMIN_EDIT_ITEMS,
    Permission.ADMIN_IMPORT_EXPORT_ITEMS,
  ].some((permission) => perms.permissions.has(permission));
}

export function canViewMaintenanceInventory(perms: LoadedPermissions): boolean {
  return canOpenOfficeInventory(perms) || [
    Permission.VIEW_INVENTORY,
    Permission.VIEW_CHECKOUT,
    Permission.CREATE_CHECKOUT,
  ].some((permission) => perms.permissions.has(permission));
}

export function maintenanceInventoryHref(q = "", page = 1): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (page > 1) params.set("page", String(page));
  return params.size ? maintenanceInventoryPath + "?" + params.toString() : maintenanceInventoryPath;
}

export function maintenanceInventoryQuery(params: Record<string, string | string[] | undefined>) {
  const q = (inventoryParam(params.q) ?? "").normalize("NFKC").trim().slice(0, 120);
  const rawPage = Number(inventoryParam(params.page));
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? Math.min(rawPage, 10_000) : 1;
  const conditions = buildInventorySearchConditions(q, {
    fields: ["name", "sku", "partNumber", "category"],
    includeVendor: false,
  });
  const where: Prisma.ItemWhereInput = { active: true, ...(conditions.length ? { AND: conditions } : {}) };
  return { q, page, where };
}

export const maintenanceInventorySelect = {
  id: true,
  name: true,
  sku: true,
  partNumber: true,
  labelNumber: true,
  onHandQty: true,
} as const satisfies Prisma.ItemSelect;
