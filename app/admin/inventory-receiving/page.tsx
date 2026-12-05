import InventoryQueueTabs from "@/app/components/inventory-queue/InventoryQueueTabs";
import { queueRememberedFilters } from "@/app/components/inventory-queue/queue-filters";
import { inventoryQueueScope } from "@/app/lib/inventory-queue-scope";
// app/admin/inventory-receiving/page.tsx
import LiveInventorySearchField from "@/app/components/LiveInventorySearchField";
import { buildOrderSearchWhere } from "@/app/lib/inventory-order-search";
import type { CSSProperties } from "react";
import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";

import { prisma } from "@/app/lib/prisma";
import { authOptions } from "@/app/lib/auth";
import { Permission, Role, InventoryOrderStatus, Prisma } from "@prisma/client";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import { loadReceivingQueue, RECEIVING_QUEUE_PATH } from "@/app/lib/inventory-receiving";
import { addToInventoryAction } from "../inventory-orders/actions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type AdminSession = {
  user?: {
    id?: string | null;
    email?: string | null;
    role?: Role | null;
  } | null;
} | null;

async function requireReceivingView() {
  const session = (await getServerSession(authOptions)) as AdminSession;
  if (!session) redirect("/login");

  const perms = await loadUserPermissions(session);
  if (perms.allowAll) return { session, perms };

  const ok = hasAnyPermission(perms, [Permission.ADMIN_VIEW_ITEMS, Permission.ADMIN_EDIT_ITEMS]);
  if (!ok) redirect("/");

  return { session, perms };
}

type Phase = InventoryOrderStatus;

function phaseLabel(s: Phase): string {
  if (s === "ORDERED") return "ORDERED";
  if (s === "ARRIVED") return "ARRIVED / PROCESSING";
  return "COMPLETED (ADDED)";
}

function rowPhaseStyle(phase: Phase): CSSProperties {
  const orderedBg = "var(--order-ordered-bg, rgba(255, 193, 7, 0.10))";
  const arrivedBg = "var(--order-arrived-bg, rgba(33, 150, 243, 0.10))";
  const addedBg = "var(--order-added-bg, rgba(76, 175, 80, 0.12))";

  const orderedBar = "var(--order-ordered-bar, rgba(255, 193, 7, 0.55))";
  const arrivedBar = "var(--order-arrived-bar, rgba(33, 150, 243, 0.55))";
  const addedBar = "var(--order-added-bar, rgba(76, 175, 80, 0.60))";

  if (phase === "ORDERED") return { background: orderedBg, borderLeft: `6px solid ${orderedBar}` };
  if (phase === "ARRIVED") return { background: arrivedBg, borderLeft: `6px solid ${arrivedBar}` };
  return { background: addedBg, borderLeft: `6px solid ${addedBar}` };
}

function fmtLocal(d: Date | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleString();
}

function money(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString(undefined, { style: "currency", currency: "USD" });
}

type SearchParams = {
  q?: string;
  itemId?: string;
  supplier?: string;
  forStoreId?: string;
  forUserId?: string;
  showCompleted?: string | string[];
  arrivedPage?: string;
  completedPage?: string;
  error?: string;
  ok?: string;
  notifyFailed?: string;
};

const ROW_INCLUDE = {
  item: { select: { id: true, sku: true, partNumber: true, name: true } },
  forStore: { select: { id: true, name: true } },
  forUser: { select: { id: true, name: true } },
  createdByUser: { select: { id: true, name: true, email: true } },
} satisfies Prisma.InventoryOrderInclude;

type Row = Prisma.InventoryOrderGetPayload<{ include: typeof ROW_INCLUDE }>;

export default async function AdminInventoryReceivingPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { perms, session } = await requireReceivingView();
  const canReceive = hasAnyPermission(perms, [Permission.ADMIN_EDIT_ITEMS]);
  const sp = await searchParams;

  // If Prisma Client isn't regenerated yet, avoid crashing.
  const anyPrisma = prisma as unknown as { inventoryOrder?: unknown };
  if (!("inventoryOrder" in anyPrisma) || !anyPrisma.inventoryOrder) {
    return (
      <main style={{ padding: 16 }}>
        <div style={{ padding: 16, maxWidth: 1400, margin: "0 auto", color: "var(--foreground)" }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <h1 className="sp-route-title" style={{ fontSize: "clamp(24px, 3.6vw, 30px)", fontWeight: 900, margin: 0 }}>Receiving Queue</h1>
            <Link
              href="/admin/items"
              style={{
                padding: "10px 14px",
                borderRadius: 12,
                border: "1px solid rgba(128,128,128,0.25)",
                background: "var(--background)",
                color: "var(--foreground)",
                textDecoration: "none",
                fontWeight: 900,
              }}
            >
              ← Items
            </Link>
          </div>

          <div
            style={{
              marginTop: 12,
              padding: 14,
              borderRadius: 14,
              border: "1px solid rgba(128,128,128,0.25)",
              background: "var(--background)",
            }}
          >
            <div style={{ fontWeight: 900, marginBottom: 6 }}>Not ready yet</div>
            <div style={{ opacity: 0.85, lineHeight: 1.5 }}>
              Your app is running with a Prisma Client that does not include <code>inventoryOrder</code> yet, so this page would crash.
              <br />
              Fix: run migration + regenerate Prisma Client (or restart dev server after <code>prisma generate</code>).
            </div>
          </div>
        </div>
      </main>
    );
  }

  const q = String(sp.q ?? "").trim();
  const itemId = String(sp.itemId ?? "").trim();
  const supplier = String(sp.supplier ?? "").trim();
  const forStoreId = String(sp.forStoreId ?? "").trim();
  const forUserId = String(sp.forUserId ?? "").trim();
  const showCompleted = ([] as string[]).concat(sp.showCompleted ?? []).includes("1");
  const error = typeof sp.error === "string" ? sp.error.slice(0, 250) : "";

  const border = "1px solid var(--border)";
  const surface = "var(--surface)";
  const fg = "var(--foreground)";

  const controlLabel: CSSProperties = { display: "grid", gap: 6, fontSize: 15, opacity: 0.9, fontWeight: 900 };
  const controlBase: CSSProperties = {
    width: "100%",
    boxSizing: "border-box",
    padding: "10px 12px",
    borderRadius: 12,
    border,
    background: "var(--input-bg)",
    borderColor: "var(--input-border)",
    color: "var(--input-fg)",
    minHeight: 48,
    fontSize: 16,
    minWidth: 0,
  };
  const btn: CSSProperties = {
    padding: "10px 14px",
    boxSizing: "border-box",
    borderRadius: 12,
    border,
    background: surface,
    color: fg,
    fontWeight: 900,
    cursor: "pointer",
    minHeight: 48,
    fontSize: 15,
    lineHeight: 1.25,
  };
  const btnPrimary: CSSProperties = {
    ...btn,
    background: "var(--order-submit-bg, rgba(76, 175, 80, 0.18))",
    border: "1px solid var(--order-submit-border, rgba(76, 175, 80, 0.45))",
  };
  const badge: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    padding: "6px 10px",
    borderRadius: 999,
    border,
    background: surface,
    fontWeight: 900,
    fontSize: 12,
    opacity: 0.95,
  };

  const wrapRow: CSSProperties = {
    display: "flex",
    flexWrap: "wrap",
    gap: 10,
    alignItems: "end",
    width: "100%",
    minWidth: 0,
  };
  const flexItem = (basis: number, grow = 1): CSSProperties => ({
    flex: `${grow} 1 ${basis}px`,
    minWidth: 0,
  });

  const where: Prisma.InventoryOrderWhereInput = {};
  if (itemId) where.itemId = itemId;
  if (supplier) where.supplierName = { contains: supplier, mode: "insensitive" };
  if (forStoreId) where.forStoreId = forStoreId;
  if (forUserId) where.forUserId = forUserId;

  Object.assign(where, buildOrderSearchWhere(q));

  const queueReader = {
    count: (filters: Prisma.InventoryOrderWhereInput) => prisma.inventoryOrder.count({ where: filters }),
    findMany: (args: Prisma.InventoryOrderFindManyArgs): Promise<Row[]> =>
      prisma.inventoryOrder.findMany({ ...args, include: ROW_INCLUDE }),
  };

  const [items, locations, users, arrived, completed] = await Promise.all([
    prisma.item.findMany({
      where: { active: true },
      orderBy: { sku: "asc" },
      select: { id: true, sku: true, partNumber: true, name: true },
    }),
    prisma.location.findMany({
      where: { active: true, receiptEnabled: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.user.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, role: true },
    }),
    loadReceivingQueue(queueReader, where, "ARRIVED", sp.arrivedPage),
    showCompleted ? loadReceivingQueue(queueReader, where, "ADDED_TO_INVENTORY", sp.completedPage) : Promise.resolve(null),
  ]);
  const rows = [...arrived.rows, ...(completed?.rows ?? [])];

  function queueHref(arrivedPage: number, completedPage: number) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ q, itemId, supplier, forStoreId, forUserId })) {
      if (value) params.set(key, value);
    }
    if (showCompleted) params.set("showCompleted", "1");
    if (arrivedPage > 1) params.set("arrivedPage", String(arrivedPage));
    if (showCompleted && completedPage > 1) params.set("completedPage", String(completedPage));
    const query = params.toString();
    return query ? RECEIVING_QUEUE_PATH + "?" + query : RECEIVING_QUEUE_PATH;
  }

  function pageLinks(kind: "arrived" | "completed", page: number, pageCount: number) {
    if (pageCount <= 1) return null;
    const label = kind === "arrived" ? "Arrived" : "Completed";
    const href = (n: number) => kind === "arrived" ? queueHref(n, completed?.page ?? 1) : queueHref(arrived.page, n);
    const linkStyle = { ...btn, textDecoration: "none", display: "inline-block" };
    return (
      <nav aria-label={label + " pages"} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        {page > 1 ? <Link href={href(page - 1)} style={linkStyle}>Previous {label.toLowerCase()}</Link> : null}
        <span style={badge}>{label}: page {page} of {pageCount}</span>
        {page < pageCount ? <Link href={href(page + 1)} style={linkStyle}>Next {label.toLowerCase()}</Link> : null}
      </nav>
    );
  }

  return (
    <main className="receiving-view" style={{ padding: "clamp(8px, 2vw, 16px)" }}>
      <style>{`
        .receiving-view :is(a, button, input, select):focus-visible { outline: 3px solid var(--brand); outline-offset: 2px; }
        .receiving-view { container-type: inline-size; }
        .receiving-view .receiving-table th { white-space: nowrap !important; overflow-wrap: normal; word-break: normal; }
        .receiving-view .receiving-table td { overflow-wrap: normal; word-break: normal; font-size: .88rem; }
        .receiving-view .receiving-table td[data-field="Item"] { overflow-wrap: anywhere; }
        .receiving-view .receiving-table :is(td[data-field="Receiving"], td[data-field="Total"]) { white-space: nowrap; }
        @container (max-width: 990px) {
          .receiving-view .receiving-table, .receiving-view .receiving-table tbody { display: block; width: 100%; }
          .receiving-view .receiving-table thead { position: absolute; width: 1px; height: 1px; padding: 0; clip-path: inset(50%); overflow: hidden; white-space: nowrap; }
          .receiving-view .receiving-table tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; }
          .receiving-view .receiving-table td { min-width: 0 !important; white-space: normal !important; overflow-wrap: anywhere; }
          .receiving-view .receiving-table td[data-field]::before { display: block; content: attr(data-field); font-size: 12px; font-weight: 750; color: var(--muted); }
          .receiving-view .receiving-table :is(td[data-field="Item"], td[data-field="Receiving"], td[colspan]) { grid-column: 1 / -1; }
          .receiving-view .receiving-table td[data-field="Item"] { order: -1; }
          .receiving-view .receiving-table td[data-field="Receiving"] button { display: inline-flex; align-items: center; }
        }
      `}</style>
      <div style={{ padding: "clamp(6px, 2vw, 16px)", maxWidth: 1400, margin: "0 auto", color: fg }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <h1 className="sp-route-title" style={{ fontSize: "clamp(24px, 3.6vw, 30px)", fontWeight: 900, margin: 0 }}>Receiving Queue</h1>

          <Link
            href="/admin/inventory-orders"
            style={{
              padding: "10px 14px",
              borderRadius: 12,
              border,
              background: surface,
              color: fg,
              textDecoration: "none",
              fontWeight: 900,
              opacity: 0.92,
            }}
          >
            ← Order History
          </Link>

          <Link
            href="/admin/live-orders"
            style={{
              padding: "10px 14px",
              borderRadius: 12,
              border,
              background: surface,
              color: fg,
              textDecoration: "none",
              fontWeight: 900,
              opacity: 0.92,
            }}
          >
            Live Orders →
          </Link>

          <Link
            href="/admin/items"
            style={{
              padding: "10px 14px",
              borderRadius: 12,
              border,
              background: surface,
              color: fg,
              textDecoration: "none",
              fontWeight: 900,
              opacity: 0.92,
            }}
          >
            Items →
          </Link>
        </div>

        <InventoryQueueTabs current="arrived" scope={inventoryQueueScope(session.user)} search={q}
          currentFilters={queueRememberedFilters("arrived", { showCompleted: showCompleted ? "1" : undefined })} />

        {error ? <p role="alert" style={{ marginTop: 12 }}>Could not complete receiving: {error}</p> : null}
        {!error && sp.ok === "1" ? <p role="status" style={{ marginTop: 12 }}>
          Receipt saved or already recorded. {sp.notifyFailed === "1" ? "Stock was updated, but the notification could not be sent." : null}
        </p> : null}

        {/* FILTERS */}
        <div style={{ marginTop: 12, border, borderRadius: 14, background: surface, padding: 12 }}>
          <div style={{ fontWeight: 900, marginBottom: 8, fontSize: 14 }}>
            Find parts that have arrived and are waiting to be added to stock.
          </div>

          <form action="/admin/inventory-receiving" method="get" style={{ display: "grid", gap: 10 }}>
            <div style={wrapRow}>
              <label style={{ ...controlLabel, ...flexItem(244, 2) }}>
                Find parts or orders
                <LiveInventorySearchField name="q" defaultValue={q} resetParams={["arrivedPage", "completedPage"]} placeholder="Part name, SKU, supplier or order ID" style={controlBase} />
              </label>

              <label style={{ ...controlLabel, ...flexItem(180, 1) }}>
                Item
                <select name="itemId" defaultValue={itemId} style={controlBase}>
                  <option value="">All</option>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.sku}
                      {it.partNumber ? ` • ${it.partNumber}` : ""} • {it.name}
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ ...controlLabel, ...flexItem(145, 1) }}>
                Supplier
                <input name="supplier" defaultValue={supplier} placeholder="Supplier…" style={controlBase} />
              </label>

              <label style={{ ...controlLabel, ...flexItem(145, 1) }}>
                For Tech
                <select name="forUserId" defaultValue={forUserId} style={controlBase}>
                  <option value="">All</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role})
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ ...controlLabel, ...flexItem(145, 1) }}>
                For Store
                <select name="forStoreId" defaultValue={forStoreId} style={controlBase}>
                  <option value="">All</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 900, opacity: 0.9 }}>
                <input type="checkbox" name="showCompleted" value="1" defaultChecked={showCompleted} />
                Include completed (added)
              </label>

              <button type="submit" style={btn}>
                Apply filters
              </button>

              <Link
                href="/admin/inventory-receiving"
                style={{ ...btn, textDecoration: "none", display: "inline-flex", alignItems: "center", opacity: 0.92 }}
              >
                Clear
              </Link>

              <span style={badge}>
                ARRIVED: <span style={{ opacity: 0.85 }}>{arrived.total}</span>
              </span>
              {completed ? <span style={badge}>
                COMPLETED: <span style={{ opacity: 0.85 }}>{completed.total}</span>
              </span> : null}
            </div>

            <div style={{ fontSize: 12, opacity: 0.8, lineHeight: 1.5 }}>
              Use <b>Add to Inventory</b> only after the full quantity arrives. If you received part of the order, open it in Order History and enter the quantity received there.
            </div>
          </form>
        </div>

        <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
          {pageLinks("arrived", arrived.page, arrived.pageCount)}
          {completed ? pageLinks("completed", completed.page, completed.pageCount) : null}
        </div>

        {/* TABLE */}
        <div style={{ marginTop: 14, overflowX: "auto", border, borderRadius: 14, background: surface }}>
          <table className="receiving-table" role="table" aria-label="Receiving orders" style={{ width: "100%", borderCollapse: "collapse", tableLayout: "auto" }}>
            <thead role="rowgroup">
              <tr role="row">
                {["Ordered", "Phase", "Item", "Qty", "Supplier", "Total", "For Tech", "For Store", "Arrived", "Added", "Receiving"].map(
                  (h) => (
                    <th
                      key={h}
                      role="columnheader"
                      scope="col"
                      style={{
                        textAlign: "left",
                        padding: 10,
                        borderBottom: border,
                        fontSize: 12,
                        opacity: 0.85,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {h}
                    </th>
                  )
                )}
              </tr>
            </thead>

            <tbody role="rowgroup">
              {rows.map((o: Row) => {
                const unit = o.unitPrice ? Number(o.unitPrice) : 0;
                const ship = o.shippingCost ? Number(o.shippingCost) : 0;
                const tax = o.taxCost ? Number(o.taxCost) : 0;
                const totalCost = unit * (o.quantity ?? 0) + ship + tax;

                const itemLabel = o.item
                  ? `${o.item.sku}${o.item.partNumber ? ` • ${o.item.partNumber}` : ""} • ${o.item.name}`
                  : o.itemId;

                const canAdd = canReceive && o.status === "ARRIVED";

                return (
                  <tr key={o.id} role="row" style={{ borderBottom: border, ...rowPhaseStyle(o.status as Phase) }}>
                    <td role="cell" data-field="Ordered" style={{ padding: 10, whiteSpace: "normal" }}>{fmtLocal(o.orderedAt)}</td>
                    <td role="cell" data-field="Phase" style={{ padding: 10, whiteSpace: "normal", fontWeight: 900 }}>{phaseLabel(o.status as Phase)}</td>
                    <td role="cell" data-field="Item" style={{ padding: 10, minWidth: 150 }}>
                      <div style={{ fontWeight: 900 }}>{itemLabel}</div>
                      <div style={{ fontSize: 12, opacity: 0.75 }}>id: {o.id}</div>
                    </td>
                    <td role="cell" data-field="Quantity" style={{ padding: 10, whiteSpace: "nowrap" }}>{o.quantity}</td>
                    <td role="cell" data-field="Supplier" style={{ padding: 10, whiteSpace: "normal" }}>
                      {o.supplierName ?? "—"}
                      {o.supplierPartNumber ? <div style={{ fontSize: 12, opacity: 0.75 }}>Part #: {o.supplierPartNumber}</div> : null}
                    </td>
                    <td role="cell" data-field="Total" style={{ padding: 10, whiteSpace: "nowrap", fontWeight: 900 }}>{money(totalCost)}</td>
                    <td role="cell" data-field="For Tech" style={{ padding: 10, whiteSpace: "normal" }}>{o.forUser?.name ?? "—"}</td>
                    <td role="cell" data-field="For Store" style={{ padding: 10, whiteSpace: "normal" }}>{o.forStore?.name ?? "—"}</td>
                    <td role="cell" data-field="Arrived" style={{ padding: 10, whiteSpace: "normal" }}>{fmtLocal(o.arrivedAt)}</td>
                    <td role="cell" data-field="Added" style={{ padding: 10, whiteSpace: "normal" }}>{fmtLocal(o.addedToInventoryAt)}</td>

                    <td role="cell" data-field="Receiving" style={{ padding: 10, verticalAlign: "top" }}>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        {canAdd ? <form action={addToInventoryAction}>
                          <input type="hidden" name="id" value={o.id} />
                          <button type="submit" style={btnPrimary}>Add to Inventory</button>
                        </form> : null}

                        <Link
                          href={`/admin/inventory-orders?q=${encodeURIComponent(o.id)}`}
                          style={{ ...btn, textDecoration: "none", display: "inline-flex", alignItems: "center", opacity: 0.92 }}
                        >
                          View in History →
                        </Link>
                      </div>

                      {o.note ? (
                        <div style={{ marginTop: 8, fontSize: 12, opacity: 0.85, maxWidth: 440, whiteSpace: "pre-wrap" }}>
                          <b>Note:</b> {o.note}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}

              {rows.length === 0 ? (
                <tr role="row">
                  <td role="cell" colSpan={11} style={{ padding: 14, opacity: 0.8 }}>
                    No orders matched these filters.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>


      </div>
    </main>
  );
}
