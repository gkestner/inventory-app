// app/maintenance/layout.tsx
import type { ReactNode } from "react";
import Link from "next/link";
import SiteNavigation from "@/app/components/SiteNavigation";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { Permission } from "@prisma/client";

import { authOptions } from "@/app/lib/auth";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import { canViewMaintenanceInventory, maintenanceInventoryPath } from "@/app/lib/maintenance-inventory";
import {
  ADMIN_VIEW_TEMPERATURE_DASHBOARD,
  ADMIN_VIEW_PREVENTATIVE_MAINTENANCE,
  CREATE_RECEIPTS,
  CREATE_WORK_ORDERS_FOR_OTHERS,
  VIEW_COMPANY_VEHICLE_LOG,
  VIEW_EQUIPMENT_TRACKING,
  VIEW_MAINTENANCE_REQUESTS,
  VIEW_PREVENTATIVE_MAINTENANCE,
  VIEW_RECEIPTS,
  VIEW_TEMPERATURE_DASHBOARD,
} from "@/app/lib/permission-constants";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type SessionUser = {
  email?: string | null;
  name?: string | null;
};

export default async function MaintenanceLayout({ children }: { children: ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  const user = session.user as SessionUser;

  const email = (user.email ?? "").trim().toLowerCase();
  if (!email) redirect("/login");

  const perms = await loadUserPermissions(session);

  const canInventory = canViewMaintenanceInventory(perms);
  const hasMaintenanceAreaAccess =
    canInventory ||
    hasAnyPermission(perms, [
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
    ]);

  if (!hasMaintenanceAreaAccess) redirect("/");

  // ✅ Checkout is permission-based ONLY (no role special-casing)
  const canCheckout = perms.allowAll || hasAnyPermission(perms, [Permission.VIEW_CHECKOUT, Permission.CREATE_CHECKOUT]);

  // ✅ Work Orders are permission-based ONLY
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

  // ✅ Travel Log is treated as part of Work Orders permissions (no VIEW_TRAVEL_LOG exists)
  const canTravelLog = canWorkOrders;

  // ✅ NEW: Live Orders board
  const canLiveOrders = perms.allowAll || hasAnyPermission(perms, [Permission.VIEW_LIVE_ORDERS]);
  const canPreventativeMaintenance = perms.allowAll || hasAnyPermission(perms, [VIEW_PREVENTATIVE_MAINTENANCE]);
  const canEquipmentTracking = perms.allowAll || hasAnyPermission(perms, [VIEW_EQUIPMENT_TRACKING]);
  const canVehicleLog = perms.allowAll || hasAnyPermission(perms, [VIEW_COMPANY_VEHICLE_LOG]);
  const canMaintenanceRequests = perms.allowAll || hasAnyPermission(perms, [VIEW_MAINTENANCE_REQUESTS]);
  const canTemperatureDashboard =
    perms.allowAll || hasAnyPermission(perms, [VIEW_TEMPERATURE_DASHBOARD, ADMIN_VIEW_TEMPERATURE_DASHBOARD]);
  const canReceipts = perms.allowAll || hasAnyPermission(perms, [VIEW_RECEIPTS, CREATE_RECEIPTS]);
  const canRoomDiagrams =
    perms.allowAll ||
    hasAnyPermission(perms, [
      Permission.VIEW_ROOM_DIAGRAMS,
      Permission.EDIT_QUICK_COUNT,
      VIEW_PREVENTATIVE_MAINTENANCE,
      ADMIN_VIEW_PREVENTATIVE_MAINTENANCE,
      Permission.ADMIN_VIEW_ITEMS,
      Permission.ADMIN_EDIT_ITEMS,
    ]);
  const canQuickCountEditor =
    perms.allowAll || hasAnyPermission(perms, [Permission.EDIT_QUICK_COUNT, Permission.ADMIN_EDIT_ITEMS]);

  return (
    <div>
      <SiteNavigation
        label="Maintenance tools"
        variant="maintenance"
        brand={<Link href="/maintenance" className="site-brand">Maintenance</Link>}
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
            {canMaintenanceRequests ? (
              <Link href="/maintenance-requests" className="site-link">
                Requests
              </Link>
            ) : null}

            {canLiveOrders ? (
              <Link href="/employee/live-orders" className="site-link">
                Live Orders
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
                  {canTravelLog ? (
                    <Link href="/maintenance/travel-log" className="site-nav-item">
                      Travel Log
                    </Link>
                  ) : null}
                  {canReceipts ? (
                    <Link href="/maintenance/receipts" className="site-nav-item">
                      Receipts
                    </Link>
                  ) : null}
                </div>
              </details>
            )}

            {(canPreventativeMaintenance || canEquipmentTracking || canVehicleLog || canTemperatureDashboard || canRoomDiagrams) && (
              <details className="site-nav-group">
                <summary className="site-nav-trigger">Maintenance tools</summary>
                <div className="site-nav-menu">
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
                  {canPreventativeMaintenance ? (
                    <Link href="/maintenance/preventative-maintenance" className="site-nav-item">
                      Preventative Maintenance
                    </Link>
                  ) : null}
                  {canEquipmentTracking ? (
                    <Link href="/maintenance/equipment-tracking" className="site-nav-item">
                      Equipment Tracking
                    </Link>
                  ) : null}
                  {canVehicleLog ? (
                    <Link href="/maintenance/vehicle-log" className="site-nav-item">
                      Vehicle Log
                    </Link>
                  ) : null}
                  {canTemperatureDashboard ? (
                    <Link href="/maintenance/temperature-dashboard" className="site-nav-item">
                      Temperature Dashboard
                    </Link>
                  ) : null}
                </div>
              </details>
            )}
          </div>

      </SiteNavigation>
      {children}
    </div>
  );
}
