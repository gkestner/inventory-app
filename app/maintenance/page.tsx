import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { Permission, Role } from "@prisma/client";

import { authOptions } from "@/app/lib/auth";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import { canViewMaintenanceInventory, maintenanceInventoryPath } from "@/app/lib/maintenance-inventory";
import { getOfficeActions, getStoreActions } from "@/app/lib/role-workspaces";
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
  role?: Role | null;
  name?: string | null;
};

export default async function MaintenanceHomePage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  const user = session.user as SessionUser;
  if (!user.email) redirect("/login");

  const perms = await loadUserPermissions(session);

  const canCheckout = perms.allowAll || hasAnyPermission(perms, [Permission.VIEW_CHECKOUT, Permission.CREATE_CHECKOUT]);
  const canInventory = canViewMaintenanceInventory(perms);
  const canWorkOrders =
    perms.allowAll ||
    hasAnyPermission(perms, [
      Permission.VIEW_WORK_ORDERS,
      Permission.CREATE_WORK_ORDERS,
      Permission.UPDATE_OWN_WORK_ORDERS,
      Permission.SUBMIT_OWN_WORK_ORDERS,
    ]);
  const canTravelLog = canWorkOrders;
  const canLiveOrders = perms.allowAll || hasAnyPermission(perms, [Permission.VIEW_LIVE_ORDERS]);
  const canOfficeEntry = perms.allowAll || hasAnyPermission(perms, [CREATE_WORK_ORDERS_FOR_OTHERS]);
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

  const groups = [
    { title: "Daily work", items: [
      { enabled: canWorkOrders, title: "Work Orders", description: "Start or finish a job, or find an older work order.", href: "/maintenance/work-orders" },
      { enabled: canInventory, title: "View Current Inventory", description: "Find a part and see how many are on hand. Read only.", href: maintenanceInventoryPath },
      { enabled: canCheckout, title: "Parts Checkout", description: "Check parts in or out, or review checkout history.", href: "/maintenance/checkout" },
      { enabled: canTravelLog, title: "Travel Log", description: "Review the travel entries tied to your work.", href: "/maintenance/travel-log" },
      { enabled: canMaintenanceRequests, title: "Maintenance Requests", description: "Send and review repair requests for a store.", href: "/maintenance-requests" },
    ] },
    { title: "Stores and equipment", items: [
      { enabled: canPreventativeMaintenance, title: "Preventative Maintenance", description: "Review and update the annual checklist for your stores.", href: "/maintenance/preventative-maintenance" },
      { enabled: canRoomDiagrams, title: "Maintenance Room Diagrams", description: "Find shelf and bin locations for parts.", href: "/maintenance/room-diagrams" },
      { enabled: canRoomDiagrams && canQuickCountEditor, title: "Quick Count Editor", description: "Enter and update inventory counts.", href: "/maintenance/room-diagrams/quick-count" },
      { enabled: canEquipmentTracking, title: "Equipment Tracking", description: "Find installed equipment by store.", href: "/maintenance/equipment-tracking" },
      { enabled: canVehicleLog, title: "Vehicle Maintenance Log", description: "Log vehicle work and check reminders.", href: "/maintenance/vehicle-log" },
      { enabled: canTemperatureDashboard, title: "Temperature Dashboard", description: "Check equipment temperatures and alerts.", href: "/maintenance/temperature-dashboard" },
    ] },
    { title: "Office and follow-up", items: [
      { enabled: getStoreActions(perms).length > 0, title: "Store Workspace", description: "Open your store's requests and compliance tools.", href: "/store" },
      { enabled: getOfficeActions(perms).length > 0, title: "Office Workspace", description: "Open purchasing and receiving shortcuts.", href: "/office" },
      { enabled: canOfficeEntry, title: "Work Orders (Office Entry)", description: "Enter a work order on behalf of a technician.", href: "/maintenance/work-orders/office-entry" },
      { enabled: canReceipts, title: "Receipt Data Entry", description: "Record receipts by date, store, and amount.", href: "/maintenance/receipts" },
      { enabled: canLiveOrders, title: "Live Orders", description: "See current order activity.", href: "/employee/live-orders" },
    ] },
  ].map((group) => ({ ...group, items: group.items.filter((item) => item.enabled) }))
    .filter((group) => group.items.length > 0);

  return (
    <main className="maintenance-home">
      <style>{`
        .maintenance-home { width: min(100%, 70rem); margin-inline: auto; padding: clamp(12px, 2vw, 22px); box-sizing: border-box; }
        .maintenance-home-title { padding: clamp(16px, 3vw, 28px); border: 1px solid var(--border); border-radius: 16px; background: linear-gradient(150deg, color-mix(in srgb, var(--brand) 14%, var(--surface)) 0%, var(--surface) 65%); }
        .maintenance-home-title h1 { margin: 0; font-size: clamp(26px, 4vw, 36px); }
        .maintenance-home-title p { margin: 6px 0 0; line-height: 1.5; }
        .maintenance-home section { margin-top: 22px; }
        .maintenance-home section h2 { margin: 0 0 10px; font-size: 20px; }
        .maintenance-home-links { margin: 0; padding: 0; list-style: none; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 10px; }
        .maintenance-home-links li { min-width: 0; display: grid; }
        .maintenance-home-links a { min-height: 62px; padding: 12px 14px; display: grid; gap: 4px; align-content: start; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); color: var(--foreground); text-decoration: none; }
        .maintenance-home-links a:hover, .maintenance-home-links a:focus-visible { background: var(--surface-2); }
        .maintenance-home-links a:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
        .maintenance-home-links strong { font-size: 17px; }
        .maintenance-home-links span { color: var(--muted); line-height: 1.4; }
      `}</style>
      <header className="maintenance-home-title">
        <h1>Maintenance Hub</h1>
        <p>Find tools for your day, from work orders and parts to store maintenance.</p>
      </header>
      {groups.length === 0 ? <p>No maintenance tools are assigned to your account.</p> : null}
      {groups.map((group) => (
        <section key={group.title} aria-label={group.title}>
          <h2>{group.title}</h2>
          <ul className="maintenance-home-links">
            {group.items.map((item) => (
              <li key={item.href}>
                <Link href={item.href} aria-label={item.href === maintenanceInventoryPath ? "View Current Inventory" : undefined} prefetch={item.href === maintenanceInventoryPath ? false : undefined}>
                  <strong>{item.title}</strong>
                  <span>{item.description}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
