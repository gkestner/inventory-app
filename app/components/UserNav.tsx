// app/components/UserNav.tsx
import Link from "next/link";
import SiteNavigation from "@/app/components/SiteNavigation";
import { getServerSession } from "next-auth";

import { authOptions } from "@/app/lib/auth";
import { Permission } from "@prisma/client";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import { canOpenOfficeInventory, canViewMaintenanceInventory, maintenanceInventoryPath } from "@/app/lib/maintenance-inventory";
import { prisma } from "@/app/lib/prisma";
import { unreadNotificationWhere } from "@/app/lib/notification-counts";
import NotificationBadge from "@/app/components/NotificationBadge";
import {
  ADMIN_VIEW_TEMPERATURE_DASHBOARD,
  CREATE_RECEIPTS,
  CREATE_WORK_ORDERS_FOR_OTHERS,
  VIEW_COMPANY_VEHICLE_LOG,
  VIEW_EQUIPMENT_TRACKING,
  VIEW_MAINTENANCE_REQUESTS,
  VIEW_PREVENTATIVE_MAINTENANCE,
  VIEW_RECEIPTS,
  VIEW_TEMPERATURE_DASHBOARD,
} from "@/app/lib/permission-constants";
import SignOutButton from "@/app/components/SignOutButton";

export const dynamic = "force-dynamic";

/**
 * UserNav
 * - ADMIN role => allow-all
 * - Non-admin => permission-gated
 */
export default async function UserNav() {
  const session = await getServerSession(authOptions);
  const perms = await loadUserPermissions(session);
  const email = String(session?.user?.email ?? "").trim().toLowerCase();
  const userId = String(session?.user?.id ?? "").trim();
  const me = userId || email
    ? await prisma.user.findUnique({ where: userId ? { id: userId } : { email }, select: { id: true, active: true } })
    : null;
  const unreadCount = me?.active
    ? await prisma.notification.count({ where: unreadNotificationWhere(me.id) })
    : 0;

  const canWorkOrders =
    perms.allowAll ||
    hasAnyPermission(perms, [
      Permission.VIEW_WORK_ORDERS,
      Permission.CREATE_WORK_ORDERS,
      CREATE_WORK_ORDERS_FOR_OTHERS,
      Permission.UPDATE_OWN_WORK_ORDERS,
      Permission.SUBMIT_OWN_WORK_ORDERS,
    ]);

  const canOfficeEntry = perms.allowAll || hasAnyPermission(perms, [CREATE_WORK_ORDERS_FOR_OTHERS]);

  const canTravelLog = perms.allowAll || hasAnyPermission(perms, [Permission.VIEW_WORK_ORDERS]);

  const canCheckout = perms.allowAll || hasAnyPermission(perms, [Permission.VIEW_CHECKOUT, Permission.CREATE_CHECKOUT]);
  const canInventory = canViewMaintenanceInventory(perms);
  const canOfficeInventory = canOpenOfficeInventory(perms);
  const canMaintenanceRequests = perms.allowAll || hasAnyPermission(perms, [VIEW_MAINTENANCE_REQUESTS]);
  const canTemperatureDashboard =
    perms.allowAll || hasAnyPermission(perms, [VIEW_TEMPERATURE_DASHBOARD, ADMIN_VIEW_TEMPERATURE_DASHBOARD]);
  const canReceipts = perms.allowAll || hasAnyPermission(perms, [VIEW_RECEIPTS, CREATE_RECEIPTS]);
  const canPreventativeMaintenance = perms.allowAll || hasAnyPermission(perms, [VIEW_PREVENTATIVE_MAINTENANCE]);
  const canEquipmentTracking = perms.allowAll || hasAnyPermission(perms, [VIEW_EQUIPMENT_TRACKING]);
  const canVehicleLog = perms.allowAll || hasAnyPermission(perms, [VIEW_COMPANY_VEHICLE_LOG]);
  const canRoomDiagrams =
    perms.allowAll || hasAnyPermission(perms, [Permission.VIEW_ROOM_DIAGRAMS, Permission.EDIT_QUICK_COUNT]);
  const canQuickCountEditor = perms.allowAll || hasAnyPermission(perms, [Permission.EDIT_QUICK_COUNT]);
  const canLiveOrders = perms.allowAll || hasAnyPermission(perms, [Permission.VIEW_LIVE_ORDERS]);

  const homeHref =
    canWorkOrders ||
    canOfficeEntry ||
    canCheckout ||
    canInventory ||
    canMaintenanceRequests ||
    canTemperatureDashboard ||
    canReceipts ||
    canPreventativeMaintenance ||
    canEquipmentTracking ||
    canVehicleLog ||
    canRoomDiagrams ||
    canQuickCountEditor ||
    canLiveOrders
      ? "/maintenance"
      : "/";

  return (
    <SiteNavigation
      label="Main navigation"
      brand={<Link href={homeHref} className="site-brand">Success Plus</Link>}
      primary={<>
          {canWorkOrders ? (
            <Link href="/maintenance/work-orders" className="site-link">
              Work Orders
            </Link>
          ) : null}

          {canCheckout ? (
            <Link href="/maintenance/checkout" className="site-link">
              Checkout
            </Link>
          ) : null}

          {canInventory ? (
            <Link href={maintenanceInventoryPath} prefetch={false} className="site-link">
              Current Inventory
            </Link>
          ) : null}

      </>}
    >
      <div className="site-nav-links">
          {canOfficeInventory ? (
            <Link href="/inventory" className="site-link">
              Office Inventory
            </Link>
          ) : null}

          {canMaintenanceRequests ? (
            <Link href="/maintenance-requests" className="site-link">
              Requests
            </Link>
          ) : null}

          {canTemperatureDashboard ? (
            <Link href="/maintenance/temperature-dashboard" className="site-link">
              Temperature Dashboard
            </Link>
          ) : null}

          {(canOfficeEntry || canTravelLog || canReceipts) && (
            <details className="site-nav-group">
              <summary className="site-nav-trigger">Operations</summary>
              <div className="site-nav-menu">
                {canOfficeEntry ? (
                  <Link href="/maintenance/work-orders/office-entry" className="site-nav-item">
                    Office Entry
                  </Link>
                ) : null}
                {canReceipts ? (
                  <Link href="/maintenance/receipts" className="site-nav-item">
                    Receipts
                  </Link>
                ) : null}
                {canTravelLog ? (
                  <Link href="/maintenance/travel-log" className="site-nav-item">
                    Travel Log
                  </Link>
                ) : null}
              </div>
            </details>
          )}

          {canLiveOrders ? (
            <Link href="/employee/live-orders" className="site-link">
              Live Orders
            </Link>
          ) : null}

          {(canPreventativeMaintenance || canEquipmentTracking || canVehicleLog || canRoomDiagrams || canQuickCountEditor) && (
            <details className="site-nav-group">
              <summary className="site-nav-trigger">Maintenance tools</summary>
              <div className="site-nav-menu">
                {canPreventativeMaintenance ? (
                  <Link href="/maintenance/preventative-maintenance/compliance" className="site-nav-item">
                    Compliance &amp; Testing
                  </Link>
                ) : null}
                {canEquipmentTracking ? (
                  <Link href="/maintenance/equipment-tracking" className="site-nav-item">
                    Equipment Tracking
                  </Link>
                ) : null}
                {canPreventativeMaintenance ? (
                  <Link href="/maintenance/preventative-maintenance" className="site-nav-item">
                    Preventative Maintenance
                  </Link>
                ) : null}
                {canRoomDiagrams ? (
                  <Link href="/maintenance/room-diagrams" className="site-nav-item">
                    Room Diagrams
                  </Link>
                ) : null}
                {canQuickCountEditor ? (
                  <Link href="/maintenance/room-diagrams/quick-count" className="site-nav-item">
                    Quick Count Editor
                  </Link>
                ) : null}
                {canVehicleLog ? (
                  <Link href="/maintenance/vehicle-log" className="site-nav-item">
                    Vehicle Log
                  </Link>
                ) : null}
              </div>
            </details>
          )}
        </div>

      <div className="site-nav-actions">
        <Link href="/notifications" className="site-link">
          Notifications
          {me?.active ? <NotificationBadge userId={me.id} initialCount={unreadCount} /> : null}
        </Link>
        <Link href="/settings" className="site-link">Settings</Link>
        <SignOutButton label="Log out" callbackUrl="/login" className="site-action" />
      </div>
    </SiteNavigation>
  );
}
