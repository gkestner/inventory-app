// app/admin/access-titles/page.tsx
import type { CSSProperties } from "react";
import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { Permission } from "@prisma/client";
import {
  ADMIN_VIEW_REPORT_FLEET_TCO,
  ADMIN_VIEW_REPORT_NOTIFICATION_EFFECTIVENESS,
  ADMIN_VIEW_REPORT_PARTS_CONSUMPTION_COSTS,
  ADMIN_VIEW_REPORT_PERMISSION_COVERAGE,
  ADMIN_VIEW_REPORT_PM_COMPLIANCE,
  ADMIN_VIEW_REPORT_SLA_BREACHES,
  ADMIN_VIEW_REPORT_TECHNICIAN_WORKLOAD,
  ADMIN_VIEW_REPORT_TEMPERATURE_INCIDENTS,
  ADMIN_VIEW_COMPANY_VEHICLES,
  ADMIN_EDIT_SUPPLIERS,
  ADMIN_VIEW_EQUIPMENT_TRACKING,
  ADMIN_VIEW_MAINTENANCE_REQUESTS,
  ADMIN_VIEW_PREVENTATIVE_MAINTENANCE,
  ADMIN_VIEW_SUPPLIERS,
  ADMIN_VIEW_TEMPERATURE_DASHBOARD,
  CREATE_COMPANY_VEHICLE_INFO,
  CREATE_RECEIPTS,
  CREATE_WORK_ORDERS_FOR_OTHERS,
  EDIT_COMPANY_VEHICLE_INFO,
  RECEIVE_NOTIFICATION_CYCLE_COUNTS,
  RECEIVE_NOTIFICATION_MAINTENANCE_REQUESTS,
  RECEIVE_NOTIFICATION_TEMPERATURE_ALERTS,
  RECEIVE_NOTIFICATION_WORK_ORDER_SCHEDULES,
  VIEW_COMPANY_VEHICLE_LOG,
  VIEW_EQUIPMENT_TRACKING,
  VIEW_INVENTORY,
  VIEW_MAINTENANCE_REQUESTS,
  VIEW_PREVENTATIVE_MAINTENANCE,
  VIEW_RECEIPTS,
  VIEW_TEMPERATURE_DASHBOARD,
} from "@/app/lib/permission-constants";

import { prisma } from "@/app/lib/prisma";
import { authOptions } from "@/app/lib/auth";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type AdminSession = {
  user?: {
    id?: string | null;
    email?: string | null;
    role?: unknown;
  } | null;
} | null;

async function requireAdmin() {
  const session = (await getServerSession(authOptions)) as AdminSession;
  if (!session) redirect("/login");
  const perms = await loadUserPermissions(session);
  if (!perms.allowAll && !hasAnyPermission(perms, [Permission.ADMIN_EDIT_USERS])) redirect("/");
  return session;
}

function nonEmpty(v: FormDataEntryValue | null): string {
  return String(v ?? "").trim();
}

function parseBool(v: FormDataEntryValue | null): boolean {
  const s = String(v ?? "").trim().toLowerCase();
  return s === "1" || s === "true" || s === "on" || s === "yes";
}

function pageWrap(): CSSProperties {
  return { padding: 16, maxWidth: 1320, margin: "0 auto", color: "var(--foreground)" };
}

function card(): CSSProperties {
  return {
    border: "1px solid var(--border)",
    background: "var(--surface)",
    borderRadius: 14,
    padding: 14,
  };
}

function label(): CSSProperties {
  return { fontSize: 12, color: "var(--muted)", display: "block", marginBottom: 6 };
}

function input(): CSSProperties {
  return {
    width: "100%",
    padding: "10px 12px",
    borderRadius: 12,
    border: "1px solid var(--input-border)",
    background: "var(--input-bg)",
    color: "var(--foreground)",
  };
}

function selectInput(): CSSProperties {
  return {
    ...input(),
    background: "var(--input-bg)",
    color: "var(--input-fg)",
  };
}

function optionStyle(): CSSProperties {
  return {
    background: "var(--input-bg)",
    color: "var(--input-fg)",
  };
}

function btn(variant: "primary" | "danger" | "ghost" = "ghost"): CSSProperties {
  const base: CSSProperties = {
    borderRadius: 12,
    padding: "10px 12px",
    fontSize: 14,
    lineHeight: "18px",
    border: "1px solid var(--input-border)",
    background: "var(--surface)",
    color: "var(--foreground)",
    cursor: "pointer",
    textDecoration: "none",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    whiteSpace: "nowrap",
  };
  if (variant === "primary") {
    return { ...base, background: "var(--brand)", borderColor: "var(--brand)", color: "var(--brand-contrast)" };
  }
  if (variant === "danger") {
    return { ...base, background: "var(--sp-accent)", borderColor: "var(--sp-accent)", color: "var(--sp-accent-text)" };
  }
  return base;
}

function hr(): CSSProperties {
  return { border: "none", borderTop: "1px solid var(--border)", margin: "12px 0" };
}

type PermMeta = {
  perm: Permission;
  module: "Admin" | "Inventory" | "Maintenance" | "Navigation" | "Notifications";
  group: string;
  label: string;
};

const PERMS: PermMeta[] = [
  { perm: Permission.VIEW_HOME, module: "Navigation", group: "Navigation", label: "View Home" },

  {
    perm: Permission.VIEW_CHECKOUT,
    module: "Inventory",
    group: "Checkout",
    label: "View Checkout",
  },
  {
    perm: VIEW_INVENTORY,
    module: "Inventory",
    group: "Items",
    label: "View Inventory (read-only)",
  },
  {
    perm: Permission.CREATE_CHECKOUT,
    module: "Inventory",
    group: "Checkout",
    label: "Create Checkout",
  },
  {
    perm: Permission.VIEW_ROOM_DIAGRAMS,
    module: "Inventory",
    group: "Room Diagrams",
    label: "View Room Diagrams",
  },
  {
    perm: Permission.EDIT_QUICK_COUNT,
    module: "Inventory",
    group: "Quick Count",
    label: "Edit Quick Count Editor",
  },

  // ✅ NEW: Live Orders board permission (general users)
  { perm: Permission.VIEW_LIVE_ORDERS, module: "Inventory", group: "Orders", label: "View Live Orders Board" },

  { perm: Permission.VIEW_WORK_ORDERS, module: "Maintenance", group: "Work Orders", label: "View Work Orders" },
  { perm: Permission.CREATE_WORK_ORDERS, module: "Maintenance", group: "Work Orders", label: "Create Work Orders" },
  {
    perm: CREATE_WORK_ORDERS_FOR_OTHERS,
    module: "Maintenance",
    group: "Work Orders",
    label: "Create Work Orders For Others (Office Entry)",
  },
  { perm: Permission.UPDATE_OWN_WORK_ORDERS, module: "Maintenance", group: "Work Orders", label: "Update Own Work Orders" },
  { perm: Permission.SUBMIT_OWN_WORK_ORDERS, module: "Maintenance", group: "Work Orders", label: "Submit Own Work Orders" },
  { perm: VIEW_PREVENTATIVE_MAINTENANCE, module: "Maintenance", group: "Preventative Maintenance", label: "View Preventative Maintenance" },
  { perm: VIEW_EQUIPMENT_TRACKING, module: "Maintenance", group: "Equipment Tracking", label: "View Equipment Tracking" },
  { perm: VIEW_COMPANY_VEHICLE_LOG, module: "Maintenance", group: "Company Vehicles", label: "View Vehicle Log" },
  { perm: VIEW_MAINTENANCE_REQUESTS, module: "Maintenance", group: "Maintenance Requests", label: "View Maintenance Requests" },
  { perm: VIEW_TEMPERATURE_DASHBOARD, module: "Maintenance", group: "Temperature Dashboard", label: "View Temperature Dashboard" },
  { perm: VIEW_RECEIPTS, module: "Maintenance", group: "Receipts", label: "View Receipts" },
  { perm: CREATE_RECEIPTS, module: "Maintenance", group: "Receipts", label: "Create Receipts" },

  {
    perm: Permission.ADMIN_VIEW_ITEMS,
    module: "Admin",
    group: "Items",
    label: "View Items (also enables Reports Hub + Inventory Alerts)",
  },
  {
    perm: Permission.ADMIN_EDIT_ITEMS,
    module: "Admin",
    group: "Items",
    label: "Edit Items (also enables resolving Inventory Alerts)",
  },
  { perm: Permission.ADMIN_IMPORT_EXPORT_ITEMS, module: "Admin", group: "Items", label: "Import / Export Items" },

  { perm: ADMIN_VIEW_SUPPLIERS, module: "Admin", group: "Tools", label: "View Suppliers" },
  { perm: ADMIN_EDIT_SUPPLIERS, module: "Admin", group: "Tools", label: "Edit Suppliers" },

  { perm: Permission.ADMIN_VIEW_USERS, module: "Admin", group: "Users", label: "View Users" },
  { perm: Permission.ADMIN_EDIT_USERS, module: "Admin", group: "Users", label: "Edit Users" },

  { perm: Permission.ADMIN_VIEW_LOCATIONS, module: "Admin", group: "Locations", label: "View Locations" },
  { perm: Permission.ADMIN_EDIT_LOCATIONS, module: "Admin", group: "Locations", label: "Edit Locations" },

  { perm: Permission.ADMIN_VIEW_WORK_ORDERS, module: "Admin", group: "Work Orders (Admin)", label: "View Work Orders" },
  { perm: Permission.ADMIN_EDIT_WORK_ORDERS, module: "Admin", group: "Work Orders (Admin)", label: "Edit Work Orders" },
  { perm: Permission.ADMIN_DELETE_WORK_ORDERS, module: "Admin", group: "Work Orders (Admin)", label: "Delete Work Orders" },

  { perm: Permission.ADMIN_VIEW_MAINTENANCE_TICKETS, module: "Admin", group: "Maintenance Tickets", label: "View Maintenance Tickets" },
  { perm: Permission.ADMIN_EXPORT_MAINTENANCE_TICKETS, module: "Admin", group: "Maintenance Tickets", label: "Export Maintenance Tickets" },
  { perm: ADMIN_VIEW_PREVENTATIVE_MAINTENANCE, module: "Admin", group: "Preventative Maintenance", label: "View Preventative Maintenance" },
  { perm: ADMIN_VIEW_EQUIPMENT_TRACKING, module: "Admin", group: "Equipment Tracking", label: "View Equipment Tracking" },
  { perm: ADMIN_VIEW_COMPANY_VEHICLES, module: "Admin", group: "Company Vehicles", label: "View Company Vehicles" },
  { perm: CREATE_COMPANY_VEHICLE_INFO, module: "Admin", group: "Company Vehicles", label: "Create Company Vehicles" },
  { perm: EDIT_COMPANY_VEHICLE_INFO, module: "Admin", group: "Company Vehicles", label: "Edit Company Vehicles" },
  { perm: ADMIN_VIEW_MAINTENANCE_REQUESTS, module: "Admin", group: "Maintenance Requests", label: "View Maintenance Requests" },
  { perm: ADMIN_VIEW_TEMPERATURE_DASHBOARD, module: "Admin", group: "Temperature Dashboard", label: "View Temperature Dashboard" },

  { perm: ADMIN_VIEW_REPORT_SLA_BREACHES, module: "Admin", group: "Reports", label: "View Report: SLA Breach Monitor" },
  {
    perm: ADMIN_VIEW_REPORT_TECHNICIAN_WORKLOAD,
    module: "Admin",
    group: "Reports",
    label: "View Report: Technician Workload",
  },
  {
    perm: ADMIN_VIEW_REPORT_TEMPERATURE_INCIDENTS,
    module: "Admin",
    group: "Reports",
    label: "View Report: Temperature Incident Timeline",
  },
  { perm: ADMIN_VIEW_REPORT_PM_COMPLIANCE, module: "Admin", group: "Reports", label: "View Report: PM Compliance Scorecard" },
  {
    perm: ADMIN_VIEW_REPORT_PARTS_CONSUMPTION_COSTS,
    module: "Admin",
    group: "Reports",
    label: "View Report: Parts Consumption + Cost",
  },
  { perm: ADMIN_VIEW_REPORT_FLEET_TCO, module: "Admin", group: "Reports", label: "View Report: Fleet TCO" },
  {
    perm: ADMIN_VIEW_REPORT_PERMISSION_COVERAGE,
    module: "Admin",
    group: "Reports",
    label: "View Report: Permission Coverage",
  },
  {
    perm: ADMIN_VIEW_REPORT_NOTIFICATION_EFFECTIVENESS,
    module: "Admin",
    group: "Reports",
    label: "View Report: Notification Effectiveness",
  },

  { perm: RECEIVE_NOTIFICATION_MAINTENANCE_REQUESTS, module: "Notifications", group: "Routing", label: "Receive Maintenance Request Notifications" },
  { perm: RECEIVE_NOTIFICATION_TEMPERATURE_ALERTS, module: "Notifications", group: "Routing", label: "Receive Temperature Alert Notifications" },
  { perm: RECEIVE_NOTIFICATION_WORK_ORDER_SCHEDULES, module: "Notifications", group: "Routing", label: "Receive PM Schedule Work Order Notifications" },
  { perm: RECEIVE_NOTIFICATION_CYCLE_COUNTS, module: "Notifications", group: "Routing", label: "Receive Cycle Count Variance Notifications" },
];

const MODULES: PermMeta["module"][] = ["Admin", "Inventory", "Maintenance", "Navigation", "Notifications"];
type ModuleFilter = PermMeta["module"] | "All";

function normalizeQuery(q: string) {
  return q.trim().toLowerCase();
}

function permsForScope(module: ModuleFilter) {
  if (module === "All") return PERMS.map((p) => p.perm);
  return PERMS.filter((p) => p.module === module).map((p) => p.perm);
}

type RawSearchParams = {
  titleId?: string | string[];
  module?: string | string[];
  q?: string | string[];
};

function firstParam(v: string | string[] | undefined): string {
  if (!v) return "";
  return Array.isArray(v) ? v[0] ?? "" : v;
}

// -------------------- Server Actions --------------------

async function createTitleAction(formData: FormData) {
  "use server";
  await requireAdmin();

  const name = nonEmpty(formData.get("name"));
  const description = nonEmpty(formData.get("description"));
  if (!name) return;

  const created = await prisma.permissionTitle.create({
    data: {
      name,
      active: true,
      description: description || null,
    },
  });

  revalidatePath("/admin/access-titles");
  redirect(`/admin/access-titles?titleId=${created.id}`);
}

async function saveTitleDetailsAction(formData: FormData) {
  "use server";
  await requireAdmin();

  const id = nonEmpty(formData.get("id"));
  const name = nonEmpty(formData.get("name"));
  const description = nonEmpty(formData.get("description"));
  const active = parseBool(formData.get("active"));

  if (!id || !name) return;

  await prisma.permissionTitle.update({
    where: { id },
    data: {
      name,
      active,
      description: description || null,
    },
  });

  revalidatePath("/admin/access-titles");
  redirect(`/admin/access-titles?titleId=${encodeURIComponent(id)}`);
}

async function deleteTitleAction(formData: FormData) {
  "use server";
  await requireAdmin();

  const id = nonEmpty(formData.get("id"));
  if (!id) return;

  await prisma.$transaction(async (tx) => {
    await tx.permissionTitlePermission.deleteMany({ where: { titleId: id } });
    await tx.permissionTitle.delete({ where: { id } });
  });

  revalidatePath("/admin/access-titles");
  redirect("/admin/access-titles");
}

async function savePermissionsAction(formData: FormData) {
  "use server";
  await requireAdmin();

  const titleId = nonEmpty(formData.get("titleId"));
  const scopeRaw = nonEmpty(formData.get("scope"));
  const scope: ModuleFilter = scopeRaw === "All" ? "All" : (scopeRaw as PermMeta["module"]);
  if (!titleId) return;

  const checked = new Set(formData.getAll("perm").map((v) => String(v)).filter(Boolean));
  const scopePerms = permsForScope(scope);

  await prisma.$transaction(async (tx) => {
    if (scope === "All") {
      await tx.permissionTitlePermission.deleteMany({ where: { titleId } });
    } else {
      await tx.permissionTitlePermission.deleteMany({
        where: { titleId, permission: { in: scopePerms } },
      });
    }

    const toInsert = scopePerms.filter((p) => checked.has(p));
    if (toInsert.length) {
      await tx.permissionTitlePermission.createMany({
        data: toInsert.map((permission) => ({ titleId, permission })),
      });
    }
  });

  revalidatePath("/admin/access-titles");

  const mod = nonEmpty(formData.get("module"));
  const q = nonEmpty(formData.get("q"));
  const params = new URLSearchParams();
  params.set("titleId", titleId);
  if (mod) params.set("module", mod);
  if (q) params.set("q", q);
  redirect(`/admin/access-titles?${params.toString()}`);
}

async function selectAllInScopeAction(formData: FormData) {
  "use server";
  await requireAdmin();

  const titleId = nonEmpty(formData.get("titleId"));
  const scopeRaw = nonEmpty(formData.get("scope"));
  const scope: ModuleFilter = scopeRaw === "All" ? "All" : (scopeRaw as PermMeta["module"]);
  if (!titleId) return;

  const scopePerms = permsForScope(scope);

  await prisma.$transaction(async (tx) => {
    if (scope === "All") {
      await tx.permissionTitlePermission.deleteMany({ where: { titleId } });
    } else {
      await tx.permissionTitlePermission.deleteMany({
        where: { titleId, permission: { in: scopePerms } },
      });
    }
    if (scopePerms.length) {
      await tx.permissionTitlePermission.createMany({
        data: scopePerms.map((permission) => ({ titleId, permission })),
      });
    }
  });

  revalidatePath("/admin/access-titles");

  const mod = nonEmpty(formData.get("module"));
  const q = nonEmpty(formData.get("q"));
  const params = new URLSearchParams();
  params.set("titleId", titleId);
  if (mod) params.set("module", mod);
  if (q) params.set("q", q);
  redirect(`/admin/access-titles?${params.toString()}`);
}

async function clearAllInScopeAction(formData: FormData) {
  "use server";
  await requireAdmin();

  const titleId = nonEmpty(formData.get("titleId"));
  const scopeRaw = nonEmpty(formData.get("scope"));
  const scope: ModuleFilter = scopeRaw === "All" ? "All" : (scopeRaw as PermMeta["module"]);
  if (!titleId) return;

  const scopePerms = permsForScope(scope);

  if (scope === "All") {
    await prisma.permissionTitlePermission.deleteMany({ where: { titleId } });
  } else {
    await prisma.permissionTitlePermission.deleteMany({
      where: { titleId, permission: { in: scopePerms } },
    });
  }

  revalidatePath("/admin/access-titles");

  const mod = nonEmpty(formData.get("module"));
  const q = nonEmpty(formData.get("q"));
  const params = new URLSearchParams();
  params.set("titleId", titleId);
  if (mod) params.set("module", mod);
  if (q) params.set("q", q);
  redirect(`/admin/access-titles?${params.toString()}`);
}

// -------------------- Page --------------------

export default async function AccessTitlesPage({
  searchParams,
}: {
  searchParams?: Promise<RawSearchParams>;
}) {
  await requireAdmin();

  const sp = (await searchParams) ?? {};

  const titleIdFromUrl = firstParam(sp?.titleId);
  const moduleFromUrl = firstParam(sp?.module);
  const qFromUrl = firstParam(sp?.q);

  const titles = await prisma.permissionTitle.findMany({
    orderBy: [{ active: "desc" }, { name: "asc" }],
  });

  const titleId = titleIdFromUrl || titles[0]?.id || null;
  const selectedTitle = titleId ? await prisma.permissionTitle.findUnique({ where: { id: titleId } }) : null;

  const existingPermRows = titleId ? await prisma.permissionTitlePermission.findMany({ where: { titleId } }) : [];
  const selectedSet = new Set<Permission>(existingPermRows.map((r) => r.permission as Permission));
  const selectedCount = selectedSet.size;
  const totalCount = PERMS.length;

  const moduleFilter: ModuleFilter =
    moduleFromUrl === "All"
      ? "All"
      : MODULES.includes(moduleFromUrl as PermMeta["module"])
        ? (moduleFromUrl as PermMeta["module"])
        : "Admin";

  const q = (qFromUrl || "").trim();
  const nq = normalizeQuery(q);

  const visible = PERMS.filter((p) => (moduleFilter === "All" ? true : p.module === moduleFilter)).filter((p) => {
    if (!nq) return true;
    return (
      p.label.toLowerCase().includes(nq) ||
      String(p.perm).toLowerCase().includes(nq) ||
      p.group.toLowerCase().includes(nq)
    );
  });

  const moduleCounts = MODULES.map((m) => {
    const perms = PERMS.filter((p) => p.module === m).map((p) => p.perm);
    const sel = perms.filter((p) => selectedSet.has(p)).length;
    return { module: m, sel, total: perms.length };
  });

  const grouped = Array.from(
    visible.reduce((m, p) => {
      const arr = m.get(p.group) ?? [];
      arr.push(p);
      m.set(p.group, arr);
      return m;
    }, new Map<string, PermMeta[]>())
  );

  return (
    <div style={pageWrap()}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h1 className="sp-route-title" style={{ margin: 0, fontSize: 26, fontWeight: 800 }}>Access Titles</h1>
          <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 6 }}>
            Create titles (roles) and assign permissions.
          </div>
        </div>

        <Link href="/admin" style={btn("ghost")}>
          Back to Admin
        </Link>
      </div>

      <div style={{ height: 14 }} />

      <div style={card()}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <form method="GET" action="/admin/access-titles" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <input type="hidden" name="module" value={moduleFilter} />
            <input type="hidden" name="q" value={q} />

            <div style={{ minWidth: 0, width: "min(20rem, 100%)" }}>
              <div style={label()}>Access Title</div>
              <select key={titleId ?? "none"} name="titleId" defaultValue={titleId ?? ""} style={selectInput()}>
                {titles.map((t) => (
                  <option key={t.id} value={t.id} style={optionStyle()}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <button type="submit" style={{ ...btn("primary"), marginTop: 18 }}>
              Switch
            </button>
          </form>

          <details>
            <summary style={{ ...btn("ghost"), listStyle: "none" }}>▶ Create new title</summary>
            <div style={{ marginTop: 10, ...card(), padding: 12 }}>
              <form action={createTitleAction} style={{ display: "grid", gap: 10, width: "min(26rem, 100%)" }}>
                <div>
                  <div style={label()}>Name</div>
                  <input name="name" style={input()} placeholder="Accounting" />
                </div>
                <div>
                  <div style={label()}>Description</div>
                  <input name="description" style={input()} placeholder="Optional" />
                </div>
                <button type="submit" style={btn("primary")}>
                  Create
                </button>
              </form>
            </div>
          </details>
        </div>
      </div>

      <div style={{ height: 14 }} />

      <div style={{ display: "grid", gridTemplateColumns: "360px 1fr", gap: 14, alignItems: "start" }}>
        <div style={card()}>
          {!selectedTitle ? (
            <div style={{ color: "var(--muted)" }}>Select a title to edit.</div>
          ) : (
            <>
              <div style={{ fontSize: 14, fontWeight: 700, color: "var(--foreground)" }}>Title Details</div>
              <div style={{ height: 10 }} />

              <form action={saveTitleDetailsAction} style={{ display: "grid", gap: 10 }}>
                <input type="hidden" name="id" value={selectedTitle.id} />

                <div>
                  <div style={label()}>Name</div>
                  <input name="name" defaultValue={selectedTitle.name ?? ""} style={input()} />
                </div>

                <div>
                  <div style={label()}>Description</div>
                  <input name="description" defaultValue={selectedTitle.description ?? ""} style={input()} />
                </div>

                <div>
                  <div style={label()}>Active</div>
                  <select name="active" defaultValue={selectedTitle.active ? "1" : "0"} style={selectInput()}>
                    <option value="1" style={optionStyle()}>
                      Active
                    </option>
                    <option value="0" style={optionStyle()}>
                      Inactive
                    </option>
                  </select>
                </div>

                <button type="submit" style={btn("primary")}>
                  Save title details
                </button>
              </form>

              <div style={{ marginTop: 10 }}>
                <form action={deleteTitleAction}>
                  <input type="hidden" name="id" value={selectedTitle.id} />
                  <button type="submit" style={btn("danger")}>
                    Delete title
                  </button>
                </form>
                <div style={{ marginTop: 8, fontSize: 12, color: "var(--muted)" }}>
                  Deleting removes it from all users automatically.
                </div>
              </div>
            </>
          )}
        </div>

        <div style={card()}>
          {!selectedTitle ? (
            <div style={{ color: "var(--muted)" }}>Select a title to edit.</div>
          ) : (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: "var(--foreground)" }}>Permissions</div>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                    Select by module + feature group.
                  </div>
                </div>

                <div style={{ fontSize: 12, color: "var(--muted)" }}>
                  Selected: <strong>{selectedCount}</strong> / {totalCount}
                </div>
              </div>

              <div style={{ height: 10 }} />

              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <form method="GET" action="/admin/access-titles" style={{ flex: 1, minWidth: 260 }}>
                  <input type="hidden" name="titleId" value={selectedTitle.id} />
                  <input type="hidden" name="module" value={moduleFilter} />
                  <input name="q" defaultValue={q} style={input()} placeholder="Search permissions..." />
                </form>

                <form action={selectAllInScopeAction}>
                  <input type="hidden" name="titleId" value={selectedTitle.id} />
                  <input type="hidden" name="scope" value={moduleFilter} />
                  <input type="hidden" name="module" value={moduleFilter} />
                  <input type="hidden" name="q" value={q} />
                  <button type="submit" style={btn("primary")}>
                    Select all
                  </button>
                </form>

                <form action={clearAllInScopeAction}>
                  <input type="hidden" name="titleId" value={selectedTitle.id} />
                  <input type="hidden" name="scope" value={moduleFilter} />
                  <input type="hidden" name="module" value={moduleFilter} />
                  <input type="hidden" name="q" value={q} />
                  <button type="submit" style={btn("ghost")}>
                    Clear all
                  </button>
                </form>

                <div style={{ fontSize: 12, color: "var(--muted)" }}>
                  Scope: <strong>{moduleFilter}</strong>
                </div>
              </div>

              <div style={{ height: 12 }} />

              <div style={{ display: "grid", gridTemplateColumns: "220px 1fr", gap: 12, alignItems: "start" }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "var(--foreground)", marginBottom: 8 }}>Modules</div>

                  <div style={{ display: "grid", gap: 8 }}>
                    {moduleCounts.map((m) => {
                      const isActive = moduleFilter === m.module;
                      const params = new URLSearchParams();
                      params.set("titleId", selectedTitle.id);
                      params.set("module", m.module);
                      if (q) params.set("q", q);
                      return (
                        <Link
                          key={m.module}
                          href={`/admin/access-titles?${params.toString()}`}
                          style={{
                            padding: "8px 10px",
                            borderRadius: 12,
                            border: `1px solid ${isActive ? "rgba(59,130,246,0.55)" : "var(--input-border)"}`,
                            background: isActive ? "rgba(59,130,246,0.20)" : "var(--surface)",
                            color: "var(--foreground)",
                            textDecoration: "none",
                            display: "block",
                            fontSize: 14,
                          }}
                        >
                          {m.module}
                          <span style={{ float: "right", opacity: 0.85 }}>
                            {m.sel}/{m.total}
                          </span>
                        </Link>
                      );
                    })}
                  </div>

                  <div style={{ marginTop: 10 }}>
                    {(() => {
                      const params = new URLSearchParams();
                      params.set("titleId", selectedTitle.id);
                      params.set("module", "All");
                      if (q) params.set("q", q);
                      const isActive = moduleFilter === "All";
                      return (
                        <Link
                          href={`/admin/access-titles?${params.toString()}`}
                          style={{
                            padding: "8px 10px",
                            borderRadius: 12,
                            border: `1px solid ${isActive ? "rgba(59,130,246,0.55)" : "var(--input-border)"}`,
                            background: isActive ? "rgba(59,130,246,0.20)" : "var(--surface)",
                            color: "var(--foreground)",
                            textDecoration: "none",
                            display: "block",
                            fontSize: 14,
                          }}
                        >
                          All
                          <span style={{ float: "right", opacity: 0.85 }}>
                            {selectedCount}/{totalCount}
                          </span>
                        </Link>
                      );
                    })()}
                  </div>
                </div>

                <div>
                  <form action={savePermissionsAction} style={{ display: "grid", gap: 10 }}>
                    <input type="hidden" name="titleId" value={selectedTitle.id} />
                    <input type="hidden" name="scope" value={moduleFilter} />
                    <input type="hidden" name="module" value={moduleFilter} />
                    <input type="hidden" name="q" value={q} />

                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <button type="submit" style={btn("primary")}>
                        Save permissions
                      </button>
                    </div>

                    <div style={hr()} />

                    {visible.length === 0 ? (
                      <div style={{ color: "var(--muted)", fontSize: 13 }}>
                        No permissions match your filters.
                      </div>
                    ) : (
                      <div style={{ display: "grid", gap: 10 }}>
                        {grouped.map(([groupName, perms]) => {
                          const total = perms.length;
                          const sel = perms.filter((p) => selectedSet.has(p.perm)).length;

                          return (
                            <div
                              key={groupName}
                              style={{
                                border: "1px solid var(--border)",
                                borderRadius: 14,
                                padding: 12,
                              }}
                            >
                              <div style={{ fontSize: 14, fontWeight: 700, color: "var(--foreground)" }}>
                                {groupName} <span style={{ opacity: 0.7, fontWeight: 600 }}>({sel}/{total})</span>
                              </div>

                              <div style={{ height: 8 }} />

                              <div style={{ display: "grid", gap: 8 }}>
                                {perms.map((p) => (
                                  <label
                                    key={p.perm}
                                    style={{
                                      display: "flex",
                                      alignItems: "flex-start",
                                      gap: 10,
                                      padding: 10,
                                      borderRadius: 12,
                                      border: "1px solid var(--border)",
                                      background: "var(--surface-2)",
                                      cursor: "pointer",
                                    }}
                                  >
                                    <input
                                      type="checkbox"
                                      name="perm"
                                      value={p.perm}
                                      defaultChecked={selectedSet.has(p.perm)}
                                      style={{ marginTop: 3 }}
                                    />
                                    <div style={{ display: "grid", gap: 2 }}>
                                      <div style={{ fontSize: 14, color: "var(--foreground)" }}>{p.label}</div>
                                      <div
                                        style={{
                                          fontSize: 12,
                                          opacity: 0.75,
                                          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                                        }}
                                      >
                                        {p.perm}
                                      </div>
                                    </div>
                                  </label>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </form>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
