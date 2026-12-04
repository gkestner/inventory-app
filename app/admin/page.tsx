// app/admin/page.tsx
import type { CSSProperties } from "react";
import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { Role, Permission } from "@prisma/client";

import { authOptions } from "@/app/lib/auth";
import { loadUserPermissions } from "@/app/lib/permissions";
import {
  ADMIN_VIEW_COMPANY_VEHICLES,
  ADMIN_VIEW_EQUIPMENT_TRACKING,
  ADMIN_VIEW_MAINTENANCE_REQUESTS,
  ADMIN_VIEW_PREVENTATIVE_MAINTENANCE,
  ADMIN_VIEW_TEMPERATURE_DASHBOARD,
  CREATE_COMPANY_VEHICLE_INFO,
  EDIT_COMPANY_VEHICLE_INFO,
} from "@/app/lib/permission-constants";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type AdminSession = {
  user?: {
    id?: string | null;
    email?: string | null;
    role?: Role | null;
  } | null;
} | null;

type PermissionsResult = {
  allowAll: boolean;
  permissions: Set<Permission>;
};

async function requireAdmin() {
  const session = (await getServerSession(authOptions)) as AdminSession;
  if (!session) redirect("/login");

  const role = (session.user as unknown as { role?: Role | null } | null)?.role ?? null;
  if (role === Role.ADMIN) return session;

  const perms = await loadUserPermissions(session as unknown as Parameters<typeof loadUserPermissions>[0]);
  const hasAdminAccess =
    perms.allowAll ||
    hasAnyPermissionLocal(perms as unknown as PermissionsResult, [
      Permission.ADMIN_VIEW_ITEMS,
      Permission.ADMIN_VIEW_USERS,
      Permission.ADMIN_VIEW_LOCATIONS,
      Permission.ADMIN_VIEW_WORK_ORDERS,
      Permission.ADMIN_VIEW_MAINTENANCE_TICKETS,
      ADMIN_VIEW_PREVENTATIVE_MAINTENANCE,
      ADMIN_VIEW_EQUIPMENT_TRACKING,
      ADMIN_VIEW_COMPANY_VEHICLES,
      CREATE_COMPANY_VEHICLE_INFO,
      EDIT_COMPANY_VEHICLE_INFO,
      ADMIN_VIEW_MAINTENANCE_REQUESTS,
      ADMIN_VIEW_TEMPERATURE_DASHBOARD,
    ]);

  if (!hasAdminAccess) redirect("/");

  return session;
}

function hasAnyPermissionLocal(perms: PermissionsResult, required: Permission[]) {
  if (perms.allowAll) return true;
  for (const p of required) {
    if (perms.permissions.has(p)) return true;
  }
  return false;
}

export default async function AdminHomePage() {
  const session = await requireAdmin();

  // loadUserPermissions returns a value that we treat as PermissionsResult here,
  // matching your actual usage across the app.
  const sessionArg = session as unknown as Parameters<typeof loadUserPermissions>[0];
  const perms = (await loadUserPermissions(sessionArg)) as unknown as PermissionsResult;

  const canItems =
    perms.allowAll ||
    hasAnyPermissionLocal(perms, [Permission.ADMIN_VIEW_ITEMS, Permission.ADMIN_EDIT_ITEMS, Permission.ADMIN_IMPORT_EXPORT_ITEMS]);

  const canOrders =
    perms.allowAll ||
    hasAnyPermissionLocal(perms, [Permission.ADMIN_VIEW_WORK_ORDERS, Permission.ADMIN_EDIT_WORK_ORDERS, Permission.ADMIN_DELETE_WORK_ORDERS]) ||
    // inventory orders often align with items permissions
    hasAnyPermissionLocal(perms, [Permission.ADMIN_VIEW_ITEMS, Permission.ADMIN_EDIT_ITEMS]);

  const canUsers = perms.allowAll || hasAnyPermissionLocal(perms, [Permission.ADMIN_VIEW_USERS, Permission.ADMIN_EDIT_USERS]);

  const canLocations = perms.allowAll || hasAnyPermissionLocal(perms, [Permission.ADMIN_VIEW_LOCATIONS, Permission.ADMIN_EDIT_LOCATIONS]);

  const canWorkOrders =
    perms.allowAll ||
    hasAnyPermissionLocal(perms, [Permission.ADMIN_VIEW_WORK_ORDERS, Permission.ADMIN_EDIT_WORK_ORDERS, Permission.ADMIN_DELETE_WORK_ORDERS]);

  const canLiveOrders =
    perms.allowAll ||
    hasAnyPermissionLocal(perms, [Permission.VIEW_LIVE_ORDERS, Permission.ADMIN_VIEW_WORK_ORDERS, Permission.ADMIN_EDIT_WORK_ORDERS]);

  const canTickets =
    perms.allowAll ||
    hasAnyPermissionLocal(perms, [Permission.ADMIN_VIEW_MAINTENANCE_TICKETS, Permission.ADMIN_EXPORT_MAINTENANCE_TICKETS]);

  const canPreventativeMaintenance = perms.allowAll || hasAnyPermissionLocal(perms, [ADMIN_VIEW_PREVENTATIVE_MAINTENANCE]);
  const canEquipmentTracking = perms.allowAll || hasAnyPermissionLocal(perms, [ADMIN_VIEW_EQUIPMENT_TRACKING]);
  const canCompanyVehicles =
    perms.allowAll || hasAnyPermissionLocal(perms, [ADMIN_VIEW_COMPANY_VEHICLES, CREATE_COMPANY_VEHICLE_INFO, EDIT_COMPANY_VEHICLE_INFO]);
  const canMaintenanceRequests = perms.allowAll || hasAnyPermissionLocal(perms, [ADMIN_VIEW_MAINTENANCE_REQUESTS]);
  const canTemperatureDashboard = perms.allowAll || hasAnyPermissionLocal(perms, [ADMIN_VIEW_TEMPERATURE_DASHBOARD]);

  type WorkspaceTile = { visible: boolean; title: string; description: string; href: string };
  const canReceiving = hasAnyPermissionLocal(perms, [Permission.ADMIN_VIEW_ITEMS, Permission.ADMIN_EDIT_ITEMS]);
  const groups: { key: string; title: string; description: string; tiles: WorkspaceTile[] }[] = [
    {
      key: "stock", title: "Inventory and ordering", description: "Find parts, track orders, and put received items into stock.",
      tiles: [
        { visible: canOrders, title: "Inventory Orders", description: "Create an order or find an earlier one.", href: "/admin/inventory-orders" },
        { visible: canOrders && !canReceiving, title: "Order Arrivals", description: "Open the arrivals section of order history.", href: "/admin/inventory-orders?tab=arrived" },
        { visible: canReceiving, title: "Receiving Queue", description: "Find delivered parts that still need to be added to inventory. For partial receipts, open the order in Inventory Orders.", href: "/admin/inventory-receiving" },
        { visible: canItems, title: "Items", description: "Find a part and review item details, suppliers or counts.", href: "/admin/items" },
        { visible: canLiveOrders, title: "Live Orders", description: "See what is ordered, what has arrived, and what is complete.", href: "/admin/live-orders" },
      ],
    },
    {
      key: "maintenance", title: "Maintenance and work orders", description: "Find work, check service history, and manage store equipment.",
      tiles: [
        { visible: canWorkOrders, title: "Work Orders", description: "Review and manage technician work orders.", href: "/admin/work-orders" },
        { visible: canMaintenanceRequests, title: "Maintenance Requests", description: "Review store issues and route them to the right technician.", href: "/admin/maintenance-requests" },
        { visible: canTickets, title: "Parts Checkout Tickets", description: "Review parts tickets, prepare invoices, or export history.", href: "/admin/maintenance-tickets" },
        { visible: canPreventativeMaintenance, title: "Preventive Maintenance", description: "Review scheduled service and completion by store.", href: "/admin/preventative-maintenance" },
        { visible: canEquipmentTracking, title: "Equipment Tracking", description: "Find installed equipment and its store history.", href: "/admin/equipment-tracking" },
        { visible: canTemperatureDashboard, title: "Temperature Dashboard", description: "Review sensor readings and temperature alerts.", href: "/maintenance/temperature-dashboard" },
        { visible: canCompanyVehicles, title: "Company Vehicles", description: "Find service records and mileage or date reminders.", href: "/admin/company-vehicles" },
      ],
    },
    {
      key: "setup", title: "People and stores", description: "Manage the users and locations available to the app.",
      tiles: [
        { visible: canUsers, title: "Users", description: "Manage employee accounts and assignments.", href: "/admin/users" },
        { visible: canLocations, title: "Locations", description: "Manage the store list used throughout the app.", href: "/admin/locations" },
      ],
    },
  ].map((group) => ({ ...group, tiles: group.tiles.filter((tile) => tile.visible) })).filter((group) => group.tiles.length > 0);

  const tileGrid: CSSProperties = {
    display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))",
  };
  const border = "1px solid var(--border)";

  return (
    <main className="office-home" style={{ display: "grid", gap: 20, maxWidth: 1250, margin: "0 auto", padding: "clamp(10px, 2.5vw, 24px)" }}>
      <style>{`
        .office-home .office-tile:hover { border-color: var(--brand); background: var(--surface-2); }
        .office-home .office-tile:focus-visible { outline: 3px solid var(--brand); outline-offset: 3px; }
      `}</style>
      <header style={{ border, borderRadius: 16, background: "var(--surface)", padding: "clamp(16px, 3vw, 24px)" }}>
        <h1 style={{ margin: 0, fontSize: "clamp(26px, 3.5vw, 36px)", lineHeight: 1.15 }}>Office Dashboard</h1>
        <p style={{ margin: "8px 0 0", color: "var(--muted)", fontSize: 16 }}>
          Start with inventory or work orders, or manage your people and stores.
        </p>
      </header>
      {groups.map((group) => (
        <section key={group.key} aria-labelledby={"office-" + group.key} style={{ display: "grid", gap: 10 }}>
          <div>
            <h2 id={"office-" + group.key} style={{ margin: 0, fontSize: 21 }}>{group.title}</h2>
            <p style={{ margin: "3px 0 0", color: "var(--muted)", fontSize: 15 }}>{group.description}</p>
          </div>
          <div style={tileGrid}>
            {group.tiles.map((tile) => (
              <Link key={tile.href} href={tile.href} prefetch={false} className="office-tile" style={{
                display: "grid", gap: 7, alignContent: "start", minHeight: 92, minWidth: 0,
                border, borderRadius: 12, background: "var(--surface)", padding: "14px 16px",
                textDecoration: "none", color: "var(--foreground)", overflowWrap: "anywhere",
              }}>
                <span style={{ fontWeight: 900, fontSize: 17 }}>{tile.title}</span>
                <span style={{ color: "var(--muted)", fontSize: 15, lineHeight: 1.4 }}>{tile.description}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
      {!groups.length ? <p>No office tools are assigned to this account.</p> : null}
    </main>
  );
}
