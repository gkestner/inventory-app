// app/admin/components/AdminNav.tsx
import Link from "next/link";
import SiteNavigation from "@/app/components/SiteNavigation";
import { getServerSession } from "next-auth";

import { authOptions } from "@/app/lib/auth";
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
  ADMIN_EDIT_SUPPLIERS,
  ADMIN_VIEW_SUPPLIERS,
  CREATE_COMPANY_VEHICLE_INFO,
  CREATE_WORK_ORDERS_FOR_OTHERS,
  EDIT_COMPANY_VEHICLE_INFO,
} from "@/app/lib/permission-constants";
import { prisma } from "@/app/lib/prisma";
import { unreadNotificationWhere } from "@/app/lib/notification-counts";
import NotificationBadge from "@/app/components/NotificationBadge";

export const dynamic = "force-dynamic";

export default async function AdminNav() {
  const session = await getServerSession(authOptions);
  const perms = await loadUserPermissions(session);
  const email = String(session?.user?.email ?? "").trim().toLowerCase();
  const userId = String(session?.user?.id ?? "").trim();
  const me = userId || email
    ? await prisma.user.findUnique({
        where: userId ? { id: userId } : { email }, select: { id: true, active: true, role: true },
      })
    : null;
  const isAdminByRole = session?.user?.role === Role.ADMIN || me?.role === Role.ADMIN;
  const unreadCount = me?.active
    ? await prisma.notification.count({ where: unreadNotificationWhere(me.id) })
    : 0;
  const isAdmin = isAdminByRole || perms.allowAll;

  const canAdminItems = isAdmin || hasAnyPermission(perms, [
    Permission.ADMIN_VIEW_ITEMS,
    Permission.ADMIN_EDIT_ITEMS,
    Permission.ADMIN_IMPORT_EXPORT_ITEMS,
  ]);

  const canAdminUsers = isAdmin || hasAnyPermission(perms, [
    Permission.ADMIN_VIEW_USERS,
    Permission.ADMIN_EDIT_USERS,
  ]);
  const canAdminSuppliers = isAdmin || hasAnyPermission(perms, [ADMIN_VIEW_SUPPLIERS, ADMIN_EDIT_SUPPLIERS]);

  const canAdminLocations = isAdmin || hasAnyPermission(perms, [
    Permission.ADMIN_VIEW_LOCATIONS,
    Permission.ADMIN_EDIT_LOCATIONS,
  ]);

  const canAdminWorkOrders = isAdmin || hasAnyPermission(perms, [
    Permission.ADMIN_VIEW_WORK_ORDERS,
    Permission.ADMIN_EDIT_WORK_ORDERS,
    Permission.ADMIN_DELETE_WORK_ORDERS,
  ]);

  const canAdminMaintenanceTickets = isAdmin || hasAnyPermission(perms, [
    Permission.ADMIN_VIEW_MAINTENANCE_TICKETS,
    Permission.ADMIN_EXPORT_MAINTENANCE_TICKETS,
  ]);
  const canAdminWorkOrderChecklists = canAdminWorkOrders;

  const canPreventativeMaintenance = isAdmin || hasAnyPermission(perms, [ADMIN_VIEW_PREVENTATIVE_MAINTENANCE]);
  const canEquipmentTracking = isAdmin || hasAnyPermission(perms, [ADMIN_VIEW_EQUIPMENT_TRACKING]);
  const canCompanyVehicles =
    isAdmin || hasAnyPermission(perms, [ADMIN_VIEW_COMPANY_VEHICLES, CREATE_COMPANY_VEHICLE_INFO, EDIT_COMPANY_VEHICLE_INFO]);
  const canMaintenanceRequests = isAdmin || hasAnyPermission(perms, [ADMIN_VIEW_MAINTENANCE_REQUESTS]);
  const canTemperatureDashboard = isAdmin || hasAnyPermission(perms, [ADMIN_VIEW_TEMPERATURE_DASHBOARD]);

  const canUserWorkOrders = isAdmin || hasAnyPermission(perms, [
    Permission.VIEW_WORK_ORDERS,
    Permission.CREATE_WORK_ORDERS,
    CREATE_WORK_ORDERS_FOR_OTHERS,
    Permission.UPDATE_OWN_WORK_ORDERS,
    Permission.SUBMIT_OWN_WORK_ORDERS,
  ]);

  const canCheckout = isAdmin || hasAnyPermission(perms, [
    Permission.VIEW_CHECKOUT,
    Permission.CREATE_CHECKOUT,
  ]);
  const canRoomDiagrams =
    isAdmin ||
    hasAnyPermission(perms, [
      Permission.VIEW_ROOM_DIAGRAMS,
      Permission.EDIT_QUICK_COUNT,
      ADMIN_VIEW_PREVENTATIVE_MAINTENANCE,
      Permission.ADMIN_VIEW_ITEMS,
      Permission.ADMIN_EDIT_ITEMS,
    ]);
  const canQuickCountEditor =
    isAdmin || hasAnyPermission(perms, [Permission.EDIT_QUICK_COUNT, Permission.ADMIN_EDIT_ITEMS]);
  const canScannerCount =
    isAdmin || hasAnyPermission(perms, [Permission.ADMIN_VIEW_ITEMS, Permission.ADMIN_EDIT_ITEMS]);
  const canAdminTravelLogs = canAdminWorkOrders || canUserWorkOrders;

  // For now: gate invoices + order history under items perms (no enum changes)
  const canAdminOrderHistory = canAdminItems;
  const canAdminInvoices = canAdminItems;
  const canAdminReports =
    isAdmin ||
    hasAnyPermission(perms, [
      Permission.ADMIN_VIEW_ITEMS,
      Permission.ADMIN_EDIT_ITEMS,
      ADMIN_VIEW_PREVENTATIVE_MAINTENANCE,
      ADMIN_VIEW_MAINTENANCE_REQUESTS,
      ADMIN_VIEW_REPORT_SLA_BREACHES,
      ADMIN_VIEW_REPORT_TECHNICIAN_WORKLOAD,
      ADMIN_VIEW_REPORT_TEMPERATURE_INCIDENTS,
      ADMIN_VIEW_REPORT_PM_COMPLIANCE,
      ADMIN_VIEW_REPORT_PARTS_CONSUMPTION_COSTS,
      ADMIN_VIEW_REPORT_FLEET_TCO,
      ADMIN_VIEW_REPORT_PERMISSION_COVERAGE,
      ADMIN_VIEW_REPORT_NOTIFICATION_EFFECTIVENESS,
    ]);
  const canAdminInventoryAlerts = canAdminItems;

  const brandHref = canAdminItems
    ? "/admin/items"
    : canAdminReports
      ? "/admin/reports"
      : canMaintenanceRequests
        ? "/admin/maintenance-requests"
        : "/admin";
  const brandLabel = canAdminItems ? "Inventory Admin" : "Admin";

  const showAccounting = canAdminInvoices;
  const showInventory = canAdminItems || canAdminOrderHistory || canAdminInventoryAlerts || canQuickCountEditor || canScannerCount;
  const showAdmin = canAdminUsers || canAdminLocations || canAdminWorkOrderChecklists || canAdminReports;
  const showOperations = canCheckout || canRoomDiagrams;
  const showWorkOrders = canAdminWorkOrders || canUserWorkOrders || canAdminMaintenanceTickets || canMaintenanceRequests || canAdminTravelLogs;
  const showFacilities =
    canPreventativeMaintenance ||
    canEquipmentTracking ||
    canCompanyVehicles ||
    canTemperatureDashboard ||
    canAdminWorkOrders;
  const showAdminTools = canAdminUsers || canAdminSuppliers;

  return (
    <SiteNavigation label="Office navigation" variant="admin" brand={<Link href={brandHref} className="site-brand">{brandLabel}</Link>}>
      <div className="site-nav-links">
          {/* Accounting */}
          {showAccounting ? (
            <details className="site-nav-group">
              <summary className="site-nav-trigger">Accounting</summary>
              <div className="site-nav-menu">
                {canAdminInvoices ? (
                  <Link href="/admin/invoices" className="site-nav-item">
                    Invoices
                  </Link>
                ) : null}
                {canAdminInvoices ? (
                  <Link href="/admin/invoices/manual-entry" className="site-nav-item">
                    Manual Invoice Entry
                  </Link>
                ) : null}
                {canAdminInvoices ? (
                  <Link href="/admin/invoices/print-batch" className="site-nav-item">
                    Invoices Batch Print
                  </Link>
                ) : null}
              </div>
            </details>
          ) : null}

          {/* Inventory */}
          {showInventory ? (
            <details className="site-nav-group">
              <summary className="site-nav-trigger">Inventory</summary>
              <div className="site-nav-menu">
                {canAdminInventoryAlerts ? (
                  <Link href="/admin/inventory-alerts" className="site-nav-item">
                    Alerts
                  </Link>
                ) : null}
                {canAdminItems ? (
                  <Link href="/admin/price-lookup" className="site-nav-item">
                    AI Price Lookup
                  </Link>
                ) : null}
                {canAdminItems ? (
                  <Link href="/admin/items" className="site-nav-item">
                    Items
                  </Link>
                ) : null}
                {canAdminOrderHistory ? (
                  <Link href="/admin/inventory-orders" className="site-nav-item">
                    Order History
                  </Link>
                ) : null}
                {canQuickCountEditor ? (
                  <Link href="/maintenance/room-diagrams/quick-count" className="site-nav-item">
                    Quick Count Editor
                  </Link>
                ) : null}
                {canScannerCount ? (
                  <Link href="/maintenance/scanner-count" className="site-nav-item">
                    Scanner Count
                  </Link>
                ) : null}
              </div>
            </details>
          ) : null}

          {/* Reports */}
          {canAdminReports ? (
            <Link href="/admin/reports" className="site-link">
              Reports
            </Link>
          ) : null}

          <Link href="/notifications" className="site-link">
            Notifications
            {me?.active ? <NotificationBadge userId={me.id} initialCount={unreadCount} /> : null}
          </Link>

          {/* Admin */}
          {showAdmin ? (
            <details className="site-nav-group">
              <summary className="site-nav-trigger">Administration</summary>
              <div className="site-nav-menu">
                {canAdminReports ? (
                  <Link href="/admin/reports/create" className="site-nav-item">
                    Create Report
                  </Link>
                ) : null}
                {canAdminLocations ? (
                  <Link href="/admin/locations" className="site-nav-item">
                    Locations
                  </Link>
                ) : null}
                {canAdminUsers ? (
                  <Link href="/admin/users" className="site-nav-item">
                    Users
                  </Link>
                ) : null}
                {canAdminWorkOrderChecklists ? (
                  <Link href="/admin/work-orders/checklists" className="site-nav-item">
                    Work Order Checklists
                  </Link>
                ) : null}
              </div>
            </details>
          ) : null}

          {/* Operations */}
          {showOperations ? (
            <details className="site-nav-group">
              <summary className="site-nav-trigger">Operations</summary>
              <div className="site-nav-menu">
                {canCheckout ? (
                  <Link href="/maintenance/checkout" className="site-nav-item">
                    Checkout
                  </Link>
                ) : null}
                {canRoomDiagrams ? (
                  <Link href="/maintenance/room-diagrams" className="site-nav-item">
                    Room Diagrams
                  </Link>
                ) : null}
              </div>
            </details>
          ) : null}

          {/* Work Orders */}
          {showWorkOrders ? (
            <details className="site-nav-group">
              <summary className="site-nav-trigger">Work Orders</summary>
              <div className="site-nav-menu">
                {canAdminMaintenanceTickets ? (
                  <Link href="/admin/maintenance-tickets" className="site-nav-item">
                    Maintenance Tickets (Parts)
                  </Link>
                ) : null}
                {canMaintenanceRequests ? (
                  <Link href="/admin/maintenance-requests" className="site-nav-item">
                    Maintenance Requests (Queue)
                  </Link>
                ) : null}
                {canAdminTravelLogs ? (
                  <Link href="/admin/travel-log" className="site-nav-item">
                    Travel Logs
                  </Link>
                ) : (
                  <span className="site-nav-item" aria-disabled="true">Travel Logs</span>
                )}
                {canAdminWorkOrders ? (
                  <Link href="/admin/work-orders" className="site-nav-item">
                    Work Orders
                  </Link>
                ) : null}
                {canUserWorkOrders ? (
                  <Link href="/maintenance/work-orders" className="site-nav-item">
                    Work Orders (User)
                  </Link>
                ) : null}
              </div>
            </details>
          ) : null}

          {/* Facilities */}
          {showFacilities ? (
            <details className="site-nav-group">
              <summary className="site-nav-trigger">Facilities</summary>
              <div className="site-nav-menu">
                {canPreventativeMaintenance ? (
                  <Link href="/admin/preventative-maintenance/compliance" className="site-nav-item">
                    Compliance &amp; Testing
                  </Link>
                ) : null}
                {canCompanyVehicles ? (
                  <Link href="/admin/company-vehicles" className="site-nav-item">
                    Company Vehicles
                  </Link>
                ) : null}
                {canEquipmentTracking ? (
                  <Link href="/admin/equipment-tracking" className="site-nav-item">
                    Equipment Tracking
                  </Link>
                ) : null}
                {canAdminWorkOrders ? (
                  <Link href="/admin/work-orders/schedules" className="site-nav-item">
                    PM Scheduler
                  </Link>
                ) : null}
                {canPreventativeMaintenance ? (
                  <Link href="/admin/preventative-maintenance" className="site-nav-item">
                    Preventative Maintenance
                  </Link>
                ) : null}
                {canTemperatureDashboard ? (
                  <Link href="/maintenance/temperature-dashboard" className="site-nav-item">
                    Temperature Dashboard
                  </Link>
                ) : null}
              </div>
            </details>
          ) : null}

          {/* Tools */}
          {showAdminTools ? (
            <details className="site-nav-group">
              <summary className="site-nav-trigger">Tools</summary>
              <div className="site-nav-menu">
                {canAdminUsers ? (
                  <Link href="/admin/audit" className="site-nav-item">
                    Audit Trail
                  </Link>
                ) : null}
                {canAdminUsers ? (
                  <Link href="/admin/permission-diagnostics" className="site-nav-item">
                    Permission Diagnostics
                  </Link>
                ) : null}
                {canAdminSuppliers ? (
                  <Link href="/admin/suppliers" className="site-nav-item">
                    Suppliers
                  </Link>
                ) : null}
              </div>
            </details>
          ) : null}
        </div>

    </SiteNavigation>
  );
}
