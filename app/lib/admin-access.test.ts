import assert from "node:assert/strict";
import test from "node:test";
import { Permission, Role } from "@prisma/client";
import { ADMIN_ENTRY_PERMISSIONS } from "./admin-access";
import { hasAnyPermission, type LoadedPermissions } from "./permissions";

function access(permissions: Permission[], allowAll = false, role: Role = Role.EMPLOYEE): LoadedPermissions {
  return { userId: "fixture", role, isAdmin: allowAll, allowAll, permissions: new Set(permissions) };
}

test("Maintenance title does not open the office workspace or grant its broad server guard", () => {
  const maintenance = access([
    Permission.VIEW_HOME, Permission.VIEW_INVENTORY, Permission.VIEW_ROOM_DIAGRAMS,
    Permission.VIEW_LIVE_ORDERS, Permission.VIEW_WORK_ORDERS, Permission.CREATE_WORK_ORDERS,
    Permission.UPDATE_OWN_WORK_ORDERS, Permission.SUBMIT_OWN_WORK_ORDERS,
    Permission.VIEW_PREVENTATIVE_MAINTENANCE, Permission.VIEW_EQUIPMENT_TRACKING,
    Permission.VIEW_COMPANY_VEHICLE_LOG, Permission.VIEW_MAINTENANCE_REQUESTS,
    Permission.VIEW_TEMPERATURE_DASHBOARD, Permission.CREATE_COMPANY_VEHICLE_INFO,
    Permission.EDIT_COMPANY_VEHICLE_INFO, Permission.RECEIVE_NOTIFICATION_MAINTENANCE_REQUESTS,
    Permission.RECEIVE_NOTIFICATION_WORK_ORDER_SCHEDULES,
  ], false, Role.MAINTENANCE);
  assert.equal(hasAnyPermission(maintenance, ADMIN_ENTRY_PERMISSIONS), false);
  assert.equal(hasAnyPermission(maintenance, [Permission.VIEW_WORK_ORDERS]), true);
  assert.equal(hasAnyPermission(maintenance, [Permission.VIEW_INVENTORY]), true);
  assert.equal(hasAnyPermission(maintenance, [Permission.VIEW_COMPANY_VEHICLE_LOG]), true);
});

test("actual administrators and explicitly delegated office users keep access", () => {
  assert.equal(hasAnyPermission(access([], true), ADMIN_ENTRY_PERMISSIONS), true);
  for (const permission of [
    Permission.ADMIN_VIEW_USERS, Permission.ADMIN_VIEW_ITEMS,
    Permission.ADMIN_VIEW_WORK_ORDERS, Permission.ADMIN_VIEW_COMPANY_VEHICLES,
  ]) {
    assert.equal(hasAnyPermission(access([permission]), ADMIN_ENTRY_PERMISSIONS), true);
  }
});
