import InventoryQueueTabs from "@/app/components/inventory-queue/InventoryQueueTabs";
import { queueRememberedFilters } from "@/app/components/inventory-queue/queue-filters";
import { inventoryQueueScope } from "@/app/lib/inventory-queue-scope";
import LiveInventorySearchField from "@/app/components/LiveInventorySearchField";
import { buildInventoryAlertSearchWhere } from "@/app/lib/inventory-related-search";
import { openInventoryAlertBacklog, readInventoryAlertBacklogApproval, resolveInventoryAlertBacklog } from "@/app/lib/inventory-alert-backlog";
// app/admin/inventory-alerts/page.tsx
import { prisma } from "@/app/lib/prisma";
import { authOptions } from "@/app/lib/auth";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import Link from "next/link";
import { InventoryAlertType, Permission, Prisma, Role } from "@prisma/client";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import SelectionButtons from "@/app/admin/inventory-alerts/SelectionButtons";

export const dynamic = "force-dynamic";

const alertLabels: Record<InventoryAlertType, string> = {
  NEGATIVE_ON_HAND: "Negative stock",
  BELOW_MIN: "Below minimum",
  TECH_REQUEST_ORDER: "Technician reorder request",
};

type SearchParams = {
  status?: string; // open | resolved | all
  type?: string; // NEGATIVE_ON_HAND | BELOW_MIN | TECH_REQUEST_ORDER | all
  q?: string;
  page?: string; // 1-based
  perPage?: string; // 10/25/50/100
  err?: string;
  ok?: string;
};

type SessionUser = {
  id?: string;
  name?: string | null;
  email?: string | null;
  role?: Role | null;
};

type AppSession = {
  user?: SessionUser;
} | null;

type AuthSession = NonNullable<AppSession>;

async function requireInventoryAlertsView(): Promise<{ session: AuthSession; canResolve: boolean }> {
  const session = (await getServerSession(authOptions)) as AppSession;
  if (!session) redirect("/login");

  const perms = await loadUserPermissions(session);
  if (perms.allowAll) return { session, canResolve: true };

  const canView = hasAnyPermission(perms, [Permission.ADMIN_VIEW_ITEMS, Permission.ADMIN_EDIT_ITEMS]);
  if (!canView) redirect("/");

  return { session, canResolve: hasAnyPermission(perms, [Permission.ADMIN_EDIT_ITEMS]) };
}

async function requireInventoryAlertsResolve(): Promise<AuthSession> {
  const session = (await getServerSession(authOptions)) as AppSession;
  if (!session) throw new Error("Unauthorized");

  const perms = await loadUserPermissions(session);
  if (perms.allowAll) return session;

  const canResolve = hasAnyPermission(perms, [Permission.ADMIN_EDIT_ITEMS]);
  if (!canResolve) throw new Error("Forbidden");

  return session;
}

function toInt(v: string | undefined, fallback: number) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function clampPerPage(v: string | undefined) {
  const n = toInt(v, 25);
  if (n === 10 || n === 25 || n === 50 || n === 100) return n;
  return 25;
}

function normalizeStatus(v: string | undefined) {
  const s = (v || "open").toLowerCase();
  if (s === "resolved" || s === "all" || s === "open") return s;
  return "open";
}

function normalizeType(v: string | undefined) {
  const t = (v || "all").toUpperCase();
  if (t === "ALL") return "all";
  if (t in InventoryAlertType) return t as InventoryAlertType;
  return "all";
}

function buildQS(params: Record<string, string | undefined>) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    const trimmed = v.trim();
    if (trimmed.length) sp.set(k, trimmed);
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

function isoShort(d: Date) {
  try {
    return d.toISOString().slice(0, 19).replace("T", " ");
  } catch {
    return String(d);
  }
}

export default async function InventoryAlertsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // Auth gate
  const { session, canResolve } = await requireInventoryAlertsView();

  const sp = await searchParams;

  const status = normalizeStatus(sp.status);
  const type = normalizeType(sp.type);
  const q = (sp.q || "").trim();
  const page = Math.max(1, toInt(sp.page, 1));
  const perPage = clampPerPage(sp.perPage);

  const errMsg = (sp.err || "").trim();
  const okMsg = (sp.ok || "").trim();
  const bulkResolveFormId = "bulkResolveAlertsForm";

  async function resolveAlertAction(formData: FormData): Promise<void> {
    "use server";

    const s = await requireInventoryAlertsResolve();

    const alertId = String(formData.get("alertId") || "");
    const resolveNote = String(formData.get("note") || "").trim();

    // Preserve current filters/pagination on redirect back
    const back = String(formData.get("back") || "/admin/inventory-alerts");

    if (!alertId) redirect(back + (back.includes("?") ? "&" : "?") + "err=" + encodeURIComponent("Missing alertId"));

    const existing = await prisma.inventoryAlert.findUnique({
      where: { id: alertId },
      select: { note: true, resolvedAt: true, type: true },
    });

    if (!existing) redirect(back + (back.includes("?") ? "&" : "?") + "err=" + encodeURIComponent("Alert not found"));

    // Prevent double-resolve races
    if (existing.resolvedAt) {
      revalidatePath("/admin/inventory-alerts");
      redirect(back + (back.includes("?") ? "&" : "?") + "ok=" + encodeURIComponent("Alert already resolved"));
    }

    // REQUIRED NOTE RULE: TECH_REQUEST_ORDER must have a resolve note (auditability)
    if (existing.type === "TECH_REQUEST_ORDER" && !resolveNote) {
      redirect(
        back +
          (back.includes("?") ? "&" : "?") +
          "err=" +
          encodeURIComponent("Resolve note is required for TECH_REQUEST_ORDER")
      );
    }

    const resolverName = s.user?.name ?? "ADMIN";
    const resolverId = s.user?.id ?? null;

    let nextNote: string | undefined = undefined;
    if (resolveNote) {
      const stamp = `[RESOLVED ${isoShort(new Date())} by ${resolverName}] ${resolveNote}`;
      nextNote = existing.note ? `${existing.note}\n${stamp}` : stamp;
    }

    await prisma.inventoryAlert.update({
      where: { id: alertId },
      data: {
        resolvedAt: new Date(),
        resolvedByUserId: resolverId,
        resolvedByName: resolverName,
        ...(nextNote !== undefined ? { note: nextNote } : {}),
      },
    });

    revalidatePath("/admin/inventory-alerts");
    redirect(back + (back.includes("?") ? "&" : "?") + "ok=" + encodeURIComponent("Resolved"));
  }

  async function bulkResolveAlertsAction(formData: FormData): Promise<void> {
    "use server";

    const s = await requireInventoryAlertsResolve();
    const back = String(formData.get("back") || "/admin/inventory-alerts");
    const note = String(formData.get("note") || "").trim();

    const ids = Array.from(
      new Set(
        formData
          .getAll("alertIds")
          .map((v) => String(v || "").trim())
          .filter(Boolean)
      )
    );

    if (ids.length === 0) {
      redirect(back + (back.includes("?") ? "&" : "?") + "err=" + encodeURIComponent("Select one or more alerts."));
    }

    const selected = await prisma.inventoryAlert.findMany({
      where: { id: { in: ids } },
      select: { id: true, type: true, note: true, resolvedAt: true },
    });

    if (selected.length === 0) {
      redirect(back + (back.includes("?") ? "&" : "?") + "err=" + encodeURIComponent("Selected alerts not found."));
    }

    const unresolved = selected.filter((a) => !a.resolvedAt);
    if (unresolved.length === 0) {
      revalidatePath("/admin/inventory-alerts");
      redirect(back + (back.includes("?") ? "&" : "?") + "ok=" + encodeURIComponent("Selected alerts were already resolved."));
    }

    const hasTechRequestOrder = unresolved.some((a) => a.type === "TECH_REQUEST_ORDER");
    if (hasTechRequestOrder && !note) {
      redirect(
        back +
          (back.includes("?") ? "&" : "?") +
          "err=" +
          encodeURIComponent("Resolve note is required when selection includes TECH_REQUEST_ORDER alerts.")
      );
    }

    const resolverName = s.user?.name ?? "ADMIN";
    const resolverId = s.user?.id ?? null;
    const now = new Date();

    if (note) {
      const stamp = `[RESOLVED ${isoShort(now)} by ${resolverName}] ${note}`;

      await prisma.$transaction(
        unresolved.map((a) =>
          prisma.inventoryAlert.update({
            where: { id: a.id },
            data: {
              resolvedAt: now,
              resolvedByUserId: resolverId,
              resolvedByName: resolverName,
              note: a.note ? `${a.note}\n${stamp}` : stamp,
            },
          })
        )
      );
    } else {
      await prisma.inventoryAlert.updateMany({
        where: { id: { in: unresolved.map((a) => a.id) }, resolvedAt: null },
        data: {
          resolvedAt: now,
          resolvedByUserId: resolverId,
          resolvedByName: resolverName,
        },
      });
    }

    revalidatePath("/admin/inventory-alerts");
    redirect(
      back +
        (back.includes("?") ? "&" : "?") +
        "ok=" +
        encodeURIComponent(`Resolved ${unresolved.length} alert(s).`)
    );
  }

  const backlogCutoff = new Date();
  const backlogFilters: Prisma.InventoryAlertWhereInput = {
    ...(type === "all" ? {} : { type }),
    ...buildInventoryAlertSearchWhere(q),
  };
  const where: Prisma.InventoryAlertWhereInput = {
    ...(status === "open"
      ? { resolvedAt: null }
      : status === "resolved"
        ? { resolvedAt: { not: null } }
        : {}),
    ...backlogFilters,
  };

  const showBacklog = canResolve && status !== "resolved";
  const [total, rows, backlog] = await Promise.all([
    prisma.inventoryAlert.count({ where }),
    prisma.inventoryAlert.findMany({
      where,
      orderBy: [{ resolvedAt: "asc" }, { createdAt: "desc" }],
      skip: (page - 1) * perPage,
      take: perPage,
      select: {
        id: true,
        type: true,
        createdAt: true,
        note: true,

        storeId: true,
        storeName: true,

        checkoutId: true,

        createdByUserId: true,
        createdByName: true,

        qtyDelta: true,
        onHandAfter: true,
        orderedAfter: true,
        availableAfter: true,
        minQtyAtTime: true,

        resolvedAt: true,
        resolvedByUserId: true,
        resolvedByName: true,

        item: {
          select: {
            id: true,
            sku: true,
            partNumber: true,
            name: true,
          },
        },
      },
    }),
    showBacklog
      ? prisma.inventoryAlert.groupBy({
          by: ["type"], where: openInventoryAlertBacklog({ filters: backlogFilters, cutoff: backlogCutoff }), _count: { _all: true },
        })
      : Promise.resolve([]),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, totalPages);

  const baseParams = {
    status,
    type: type === "all" ? "all" : type,
    q: q || undefined,
    perPage: String(perPage),
  };

  const backUrl = "/admin/inventory-alerts" + buildQS({ ...baseParams, page: String(safePage) });

  const requestCount = backlog.find(({ type }) => type === InventoryAlertType.TECH_REQUEST_ORDER)?._count._all ?? 0;
  const stockCount = backlog.reduce((sum, row) => sum + row._count._all, 0) - requestCount;

  async function resolveBacklogAction(formData: FormData): Promise<void> {
    "use server";

    const session = await requireInventoryAlertsResolve();
    const back = "/admin/inventory-alerts" + buildQS({ ...baseParams, page: "1" });
    const go = (key: "err" | "ok", message: string): never => redirect(back + "&" + key + "=" + encodeURIComponent(message));
    let approval: ReturnType<typeof readInventoryAlertBacklogApproval>;
    try {
      approval = readInventoryAlertBacklogApproval(formData);
    } catch (error) {
      return go("err", error instanceof Error ? error.message : "Confirm the alert backlog first.");
    }
    const outcome = await prisma.$transaction((tx) => resolveInventoryAlertBacklog(tx, {
      ...approval,
      filters: backlogFilters, cutoff: backlogCutoff,
      actor: { id: session.user?.id ?? null, name: session.user?.name ?? "ADMIN" },
      resolvedAt: new Date(),
    }), { timeout: 15_000 });
    revalidatePath("/admin/inventory-alerts");
    revalidatePath("/admin");
    if (outcome.requests) revalidatePath("/admin/reports/needs-ordering");
    return go("ok", outcome.stock + outcome.requests
      ? `Resolved ${outcome.stock} stock alerts and ${outcome.requests} technician reorder requests. Newer alerts were left open.`
      : "No matching alerts were resolved. Newer alerts were left open.");
  }

  return (
    <div className="inventory-alerts" style={{ padding: "clamp(8px, 2vw, 16px)", width: "100%", maxWidth: "100%", minWidth: 0 }}>
      <style>{`
        .inventory-alerts { container-type: inline-size; }
        .inventory-alerts .alert-filters, .inventory-alerts .alert-bulk { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; padding: 12px; margin-bottom: 12px; border: 1px solid var(--border); border-radius: var(--sp-radius, 10px); background: var(--surface); }
        .inventory-alerts .alert-filters label { display: grid; gap: 3px; min-width: 0; font-size: .88rem; font-weight: 700; }
        .inventory-alerts .alert-bulk p { flex: 1 0 100%; margin: 0; color: var(--muted); font-size: .86rem; }
        .inventory-alerts .alert-bulk form { display: flex; flex: 1 1 22rem; gap: 8px; min-width: 0; flex-wrap: wrap; align-items: end; }
        .inventory-alerts .alert-bulk form label { flex: 1 1 10rem; min-width: 0; }
        .inventory-alerts .alert-bulk form input { width: 100%; }
        .inventory-alerts :is(form label, .row-note) { min-width: 0; }
        .inventory-alerts :is(.alert-filters input, .alert-filters select, .alert-bulk input, .alert-table input[name=note]) { box-sizing: border-box; width: 100%; min-height: 44px; }
        .inventory-alerts :is(button, .alert-reset) { min-height: 44px; padding: 6px 11px; color: var(--foreground); background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; text-decoration: none; white-space: nowrap; }
        .inventory-alerts .alert-backlog { margin-bottom: 12px; padding: 9px 12px; border: 1px solid var(--border); border-radius: var(--sp-radius, 10px); background: var(--surface); }
        .inventory-alerts .alert-backlog summary { min-height: 44px; padding-block: 10px; cursor: pointer; font-weight: 750; }
        .inventory-alerts .alert-backlog form { display: grid; justify-items: start; gap: 9px; margin-block-end: 5px; }
        .inventory-alerts .alert-backlog form p { margin: 0; color: var(--muted); }
        .inventory-alerts .alert-backlog form label { display: flex; align-items: center; gap: 6px; }
        .inventory-alerts .alert-backlog input[type="text"] { min-height: 44px; }
        .inventory-alerts .alert-reset { display: inline-flex; align-items: center; }
        .inventory-alerts .alert-table-shell { overflow-x: auto; max-width: 100%; border: 1px solid var(--border); border-radius: var(--sp-radius, 10px); }
        .inventory-alerts .alert-table { table-layout: auto; border-collapse: collapse; }
        .inventory-alerts .alert-table :is(td, th) { padding: 10px; vertical-align: top; overflow-wrap: normal; word-break: normal; }
        .inventory-alerts .alert-table th { font-size: .82rem; text-align: start; white-space: nowrap !important; }
        .inventory-alerts .alert-table td[data-field="Item"] { min-width: 9.5rem; }
        .inventory-alerts .alert-table td[data-field="Resolution"] { min-width: 10rem; }
        .inventory-alerts .alert-table td[data-field="Stock"] { min-width: 8.75rem; }
        .inventory-alerts .alert-note, .inventory-alerts .alert-table td[data-field="Item"] { overflow-wrap: anywhere; }
        .inventory-alerts .row-note { display: grid; gap: 5px; }
        .inventory-alerts .row-note label { font-size: .78rem; }
        .inventory-alerts .row-note button { justify-self: start; }
        .inventory-alerts .alert-status { border-radius: 999px; display: inline-block; padding: 2px 7px; background: var(--surface-2); font-size: .83rem; font-weight: 750; white-space: nowrap; }
        .inventory-alerts .alert-stock { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 3px 6px; margin: 0; }
        .inventory-alerts .alert-stock dt { margin: 0; color: var(--muted); font-size: .7rem; }
        .inventory-alerts .alert-stock dd { margin: 0; font-weight: 750; font-variant-numeric: tabular-nums; }
        @container (max-width: 63rem) {
          .inventory-alerts .alert-table-shell { border: 0; }
          .inventory-alerts .alert-table, .inventory-alerts .alert-table tbody { display: block; background: transparent; }
          .inventory-alerts .alert-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
          .inventory-alerts .alert-table tbody { display: grid; gap: 10px; }
          .inventory-alerts .alert-table tbody tr { border: 1px solid var(--border); border-radius: var(--sp-radius, 10px); background: var(--surface); display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 0; padding: 4px; }
          .inventory-alerts .alert-table tbody td { display: block; min-width: 0 !important; padding: 7px 10px; font-size: .9rem; }
          .inventory-alerts .alert-table td[data-field]::before { content: attr(data-field); display: block; color: var(--muted); font-weight: 750; font-size: .74rem; margin-bottom: 3px; }
          .inventory-alerts .alert-table td[data-field="Item"] { order: -2; grid-column: 1 / -1; padding-bottom: 8px; border-bottom: 1px solid var(--border); }
          .inventory-alerts .alert-table :is(td[data-field="Resolution"], td[data-field="Stock"], td[colspan]) { grid-column: 1 / -1; }
          .inventory-alerts .alert-table td[data-field="Resolution"] { border-top: 1px solid var(--border); }
          .inventory-alerts .alert-table td[data-field="Stock"] .alert-stock { grid-template-columns: repeat(4,minmax(0,1fr)); }
          .inventory-alerts .alert-table td[data-field="Resolution"]::before { display: none; }
        }
      `}</style>
      <h1 className="sp-route-title" style={{ fontSize: 20, fontWeight: 700, marginBottom: 12 }}>Inventory Alerts</h1>

      <InventoryQueueTabs current="alerts" scope={inventoryQueueScope(session.user)} search={q}
        currentFilters={queueRememberedFilters("alerts", { status, type, perPage: String(perPage) })} />

      {errMsg ? (
        <div style={{ padding: 10, marginBottom: 10, border: "1px solid rgba(255,0,0,0.35)", borderRadius: 8 }}>
          ❌ {errMsg}
        </div>
      ) : null}

      {okMsg ? (
        <div style={{ padding: 10, marginBottom: 10, border: "1px solid rgba(128,128,128,0.25)", borderRadius: 8 }}>
          ✅ {okMsg}
        </div>
      ) : null}

      <form method="get" className="alert-filters">
        <label>
          <span style={{ opacity: 0.8 }}>Status</span>
          <select name="status" defaultValue={status} style={{ padding: "6px 8px" }}>
            <option value="open">Open</option>
            <option value="resolved">Resolved</option>
            <option value="all">All</option>
          </select>
        </label>

        <label>
          <span style={{ opacity: 0.8 }}>Type</span>
          <select name="type" defaultValue={type === "all" ? "all" : type} style={{ padding: "6px 8px" }}>
            <option value="all">All</option>
            <option value="NEGATIVE_ON_HAND">Negative stock</option>
            <option value="BELOW_MIN">Below minimum</option>
            <option value="TECH_REQUEST_ORDER">Technician reorder request</option>
          </select>
        </label>

        <label>
          <span style={{ opacity: 0.8 }}>Search</span>
          <LiveInventorySearchField
            name="q"
            defaultValue={q}
            placeholder="sku, item name, store, tech, ticket id…"
            style={{ padding: "6px 8px" }}
          />
        </label>

        <label>
          <span style={{ opacity: 0.8 }}>Per page</span>
          <select name="perPage" defaultValue={String(perPage)} style={{ padding: "6px 8px" }}>
            <option value="10">10</option>
            <option value="25">25</option>
            <option value="50">50</option>
            <option value="100">100</option>
          </select>
        </label>

        <button type="submit" style={{ padding: "6px 10px", fontWeight: 600 }}>
          Apply
        </button>

        <Link href="/admin/inventory-alerts" className="alert-reset">
          Reset
        </Link>
      </form>

      <div style={{ opacity: 0.8, marginBottom: 10 }}>
        {total === 0
          ? "Showing 0 of 0"
          : `Showing ${(safePage - 1) * perPage + 1}-${Math.min(safePage * perPage, total)} of ${total}`}
      </div>

      {canResolve && <div className="alert-bulk">
        <p>Resolve multiple open alerts. A note is required for technician reorder requests.</p>
        <SelectionButtons key={backUrl} />
        <form id={bulkResolveFormId} action={bulkResolveAlertsAction}>
          <input type="hidden" name="back" value={backUrl} />
          <label>
            Resolution note
            <input name="note" placeholder="Add a note for the selected alerts" />
          </label>
          <button type="submit">Resolve Selected</button>
        </form>
      </div>}

      {showBacklog && stockCount + requestCount > 0 && (
        <details className="alert-backlog">
          <summary>Resolve alert backlog across all pages</summary>
          <form action={resolveBacklogAction}>
            <p>
              Current filters: {stockCount.toLocaleString("en-US")} open stock alerts and {requestCount.toLocaleString("en-US")} open technician reorder requests. New alerts and resolved history are not affected.
            </p>
            {!!requestCount && <>
              <label><input type="checkbox" name="includeTechRequests" value="yes" /> Include technician reorder requests (removes their flags from Needs Ordering)</label>
              <label>Resolution note for included technician requests <input type="text" name="technicianNote" maxLength={300} /></label>
            </>}
            <label><input type="checkbox" name="confirmBacklog" value="yes" required /> I reviewed the filters and want to resolve the matching open alerts shown above.</label>
            <button type="submit">Resolve matching backlog</button>
          </form>
        </details>
      )}

      <div className="alert-table-shell">
        <table className="alert-table" role="table" aria-label="Inventory alerts">
          <thead role="rowgroup">
            <tr role="row">
              {["Select", "Created", "Type", "Item", "Store", "Ticket", "Change", "Stock", "Status", "Resolution"].map((h) => (
                <th role="columnheader" scope="col" key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rows.map((r) => {
              const resolved = !!r.resolvedAt;
              const ticketLink = r.checkoutId ? `/admin/maintenance-tickets/${r.checkoutId}/invoice` : null;
              const noteRequired = r.type === "TECH_REQUEST_ORDER";

              return (
                <tr key={r.id} role="row" style={{ borderBottom: "1px solid rgba(128,128,128,0.15)" }}>
                  <td role="cell" data-field="Select">
                    {resolved || !canResolve ? (
                      <span style={{ opacity: 0.45 }}>—</span>
                    ) : (
                      <input type="checkbox" name="alertIds" value={r.id} form={bulkResolveFormId} aria-label={`Select alert ${r.id}`} />
                    )}
                  </td>
                  <td role="cell" data-field="Created">{new Date(r.createdAt).toLocaleString()}</td>
                  <td role="cell" data-field="Type">{alertLabels[r.type]}</td>

                  <td role="cell" data-field="Item">
                    <div style={{ fontWeight: 700 }}>{r.item?.sku}</div>
                    <div style={{ opacity: 0.85, fontSize: 12 }}>
                      {r.item?.name}
                      {r.item?.partNumber ? ` • ${r.item.partNumber}` : ""}
                    </div>
                    {r.note ? (
                      <div className="alert-note" style={{ marginTop: 6, fontSize: 12, opacity: 0.85, maxWidth: 520, whiteSpace: "pre-wrap" }}>
                        {r.note}
                      </div>
                    ) : null}
                  </td>

                  <td role="cell" data-field="Store">
                    <div style={{ fontWeight: 600 }}>{r.storeName || "-"}</div>
                    <div style={{ opacity: 0.75, fontSize: 12 }}>{r.createdByName ? `By: ${r.createdByName}` : ""}</div>
                  </td>

                  <td role="cell" data-field="Ticket">
                    {r.checkoutId && ticketLink ? (
                      <Link href={ticketLink} style={{ textDecoration: "underline", fontFamily: "monospace", overflowWrap: "anywhere" }}>
                        {r.checkoutId.slice(0, 10)}…
                      </Link>
                    ) : (
                      <span style={{ opacity: 0.6 }}>—</span>
                    )}
                  </td>

                  <td role="cell" data-field="Change">{r.qtyDelta ?? "—"}</td>

                  <td role="cell" data-field="Stock">
                    <dl className="alert-stock">
                      <div><dt>On hand</dt><dd>{r.onHandAfter ?? "—"}</dd></div>
                      <div><dt>Ordered</dt><dd>{r.orderedAfter ?? "—"}</dd></div>
                      <div><dt>Available</dt><dd>{r.availableAfter ?? "—"}</dd></div>
                      <div><dt>Minimum</dt><dd>{r.minQtyAtTime ?? "—"}</dd></div>
                    </dl>
                  </td>

                  <td role="cell" data-field="Status">
                    {resolved ? (
                      <div>
                        <div className="alert-status">Resolved</div>
                        <div style={{ fontSize: 12, opacity: 0.85 }}>{r.resolvedByName ? `by ${r.resolvedByName}` : ""}</div>
                      </div>
                    ) : (
                      <span className="alert-status">Open</span>
                    )}
                  </td>

                  <td role="cell" data-field="Resolution">
                    {resolved || !canResolve ? (
                      <span style={{ opacity: 0.6 }}>—</span>
                    ) : (
                      <form action={resolveAlertAction} className="row-note">
                        <input type="hidden" name="alertId" value={r.id} />
                        <input type="hidden" name="back" value={backUrl} />
                        <label>
                          Note {noteRequired ? "(required)" : "(optional)"}
                          <input name="note" required={noteRequired} />
                        </label>
                        <button type="submit" style={{ padding: "6px 10px", fontWeight: 700 }}>
                          Resolve
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}

            {rows.length === 0 ? (
              <tr role="row">
                <td role="cell" colSpan={10} style={{ padding: 14, opacity: 0.8 }}>
                  No alerts match your filters.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12 }}>
        <Link
          href={"/admin/inventory-alerts" + buildQS({ ...baseParams, page: String(Math.max(1, safePage - 1)) })}
          style={{
            pointerEvents: safePage <= 1 ? "none" : "auto",
            opacity: safePage <= 1 ? 0.5 : 1,
            textDecoration: "underline",
          }}
        >
          Prev
        </Link>

        <div style={{ opacity: 0.85 }}>
          Page {safePage} / {totalPages}
        </div>

        <Link
          href={"/admin/inventory-alerts" + buildQS({ ...baseParams, page: String(Math.min(totalPages, safePage + 1)) })}
          style={{
            pointerEvents: safePage >= totalPages ? "none" : "auto",
            opacity: safePage >= totalPages ? 0.5 : 1,
            textDecoration: "underline",
          }}
        >
          Next
        </Link>
      </div>
    </div>
  );
}
