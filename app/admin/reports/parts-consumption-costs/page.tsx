import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { Permission } from "@prisma/client";

import { authOptions } from "@/app/lib/auth";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import { prisma } from "@/app/lib/prisma";
import { ADMIN_VIEW_REPORT_PARTS_CONSUMPTION_COSTS } from "@/app/lib/permission-constants";
import { partsConsumptionQuery } from "@/app/lib/parts-consumption-report";
import { reportItemOptions } from "@/app/lib/report-item-options";
import ItemPicker from "@/app/admin/inventory-orders/ItemPicker";

export const dynamic = "force-dynamic";

type SearchParams = {
  from?: string;
  to?: string;
  itemId?: string;
  includeVoided?: string;
};

type SessionShape = {
  user?: {
    email?: string | null;
  } | null;
} | null;

async function requireReportAccess() {
  const session = (await getServerSession(authOptions)) as SessionShape;
  if (!session) redirect("/login");

  const perms = await loadUserPermissions(session);
  if (!perms.allowAll && !hasAnyPermission(perms, [ADMIN_VIEW_REPORT_PARTS_CONSUMPTION_COSTS, Permission.ADMIN_VIEW_ITEMS, Permission.ADMIN_EDIT_ITEMS])) {
    redirect("/");
  }
}

export default async function PartsConsumptionCostsReportPage({
  searchParams,
}: {
  searchParams?: Promise<SearchParams>;
}) {
  await requireReportAccess();

  const sp = (await searchParams) ?? {};
  const { from, to, itemId, includeVoided, dateError, where } = partsConsumptionQuery(sp);
  const exportHref = `/api/admin/reports/excel?report=parts-consumption-costs&from=${encodeURIComponent(
    from
  )}&to=${encodeURIComponent(to)}&itemId=${encodeURIComponent(itemId)}&includeVoided=${includeVoided ? "1" : "0"}`;

  const itemOptions = await reportItemOptions();

  const rows = dateError ? [] : await prisma.partsCheckoutTicket.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      storeId: true,
      storeName: true,
      store: { select: { name: true } },
      itemId: true,
      item: { select: { sku: true, partNumber: true, name: true } },
      skuSnapshot: true,
      partNumberSnapshot: true,
      nameSnapshot: true,
      quantity: true,
      costSnapshot: true,
      createdAt: true,
      createdByName: true,
    },
  });

  const byStore = new Map<string, { store: string; qty: number; cost: number; lines: number }>();
  const byItem = new Map<string, { id: string; sku: string; partNumber: string; name: string; qty: number; cost: number; lines: number }>();

  for (const row of rows) {
    const estCost = Number(row.costSnapshot ?? 0) * row.quantity;

    const s = byStore.get(row.storeId) ?? { store: row.store.name || row.storeName, qty: 0, cost: 0, lines: 0 };
    s.qty += row.quantity;
    s.cost += estCost;
    s.lines += 1;
    byStore.set(row.storeId, s);

    const i = byItem.get(row.itemId) ?? {
      id: row.itemId,
      sku: row.item.sku || row.skuSnapshot,
      partNumber: row.item.partNumber ?? row.partNumberSnapshot ?? "",
      name: row.item.name || row.nameSnapshot,
      qty: 0,
      cost: 0,
      lines: 0,
    };
    i.qty += row.quantity;
    i.cost += estCost;
    i.lines += 1;
    byItem.set(row.itemId, i);
  }

  const storeRows = Array.from(byStore.entries()).map(([id, value]) => ({ id, ...value }))
    .sort((a, b) => b.cost - a.cost);

  const itemRows = Array.from(byItem.values()).sort((a, b) => b.cost - a.cost);

  const border = "1px solid var(--border)";

  return (
    <main style={{ padding: 16 }}>
      <div style={{ maxWidth: 1300, margin: "0 auto", display: "grid", gap: 12 }}>
        <section style={{ border, borderRadius: 14, background: "var(--surface)", padding: 16 }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <h1 className="sp-route-title" style={{ margin: 0, fontSize: 28, fontWeight: 900 }}>Parts Consumption + Cost</h1>
            <Link href="/admin/reports" style={{ textDecoration: "none", fontWeight: 800 }}>
              Back to Reports
            </Link>
            <Link href={exportHref} style={{ textDecoration: "none", fontWeight: 800 }}>
              Export Excel
            </Link>
          </div>
          <p style={{ margin: "8px 0 0", color: "var(--muted)" }}>
            All available checkout dates are included when dates are blank. Estimated spend is quantity × checkout cost snapshot. Voided tickets are excluded unless selected.
          </p>
        </section>

        <form method="get" style={{ border, borderRadius: 14, background: "var(--surface)", padding: 12, display: "grid", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
            <label style={{ display: "grid", gap: 5 }}>
              Item
              <ItemPicker items={itemOptions} defaultId={itemId} placeholder="Type part of an item #, SKU, part #, or name…" />
            </label>
            <label>
              From
              <input type="date" name="from" defaultValue={from} />
            </label>
            <label>
              To
              <input type="date" name="to" defaultValue={to} />
            </label>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input type="checkbox" name="includeVoided" value="1" defaultChecked={includeVoided} />
              Include voided tickets
            </label>
          </div>
          {dateError ? <p role="alert" style={{ color: "#b42318", margin: 0 }}>Enter valid dates with From on or before To.</p> : null}
          <button type="submit" style={{ width: 180, padding: "9px 12px", borderRadius: 10, border, fontWeight: 800 }}>
            Run Report
          </button>
        </form>

        <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
          <article style={{ border, borderRadius: 12, background: "var(--surface)", padding: 12 }}>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>Ticket Lines</div>
            <div style={{ fontSize: 30, fontWeight: 900 }}>{rows.length}</div>
          </article>
          <article style={{ border, borderRadius: 12, background: "var(--surface)", padding: 12 }}>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>Estimated Cost</div>
            <div style={{ fontSize: 30, fontWeight: 900 }}>${itemRows.reduce((sum, i) => sum + i.cost, 0).toFixed(2)}</div>
          </article>
        </section>

        <section data-report-scroll role="region" aria-label="Parts costs by store table" tabIndex={0} style={{ border, borderRadius: 14, background: "var(--surface)", overflow: "auto" }}>
          <h2 style={{ margin: 0, padding: 12, borderBottom: border, fontSize: 18, fontWeight: 900 }}>By Store</h2>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                {["Store", "Qty", "Lines", "Est Cost"].map((h) => (
                  <th key={h} style={{ textAlign: "left", padding: 10, borderBottom: border }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {storeRows.map((s) => (
                <tr key={s.id}>
                  <td style={{ padding: 10, borderBottom: border, fontWeight: 800 }}>{s.store}</td>
                  <td style={{ padding: 10, borderBottom: border }}>{s.qty}</td>
                  <td style={{ padding: 10, borderBottom: border }}>{s.lines}</td>
                  <td style={{ padding: 10, borderBottom: border }}>${s.cost.toFixed(2)}</td>
                </tr>
              ))}
              {storeRows.length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ padding: 12, color: "var(--muted)" }}>
                    No rows in selected date range.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </section>

        <section data-report-scroll role="region" aria-label="Top items by cost table" tabIndex={0} style={{ border, borderRadius: 14, background: "var(--surface)", overflow: "auto" }}>
          <h2 style={{ margin: 0, padding: 12, borderBottom: border, fontSize: 18, fontWeight: 900 }}>Top Items By Cost</h2>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                {["SKU", "Part #", "Name", "Qty", "Lines", "Est Cost"].map((h) => (
                  <th key={h} style={{ textAlign: "left", padding: 10, borderBottom: border }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {itemRows.map((i) => (
                <tr key={i.id}>
                  <td style={{ padding: 10, borderBottom: border }}>{i.sku}</td>
                  <td style={{ padding: 10, borderBottom: border }}>{i.partNumber || "-"}</td>
                  <td style={{ padding: 10, borderBottom: border, fontWeight: 800 }}>{i.name}</td>
                  <td style={{ padding: 10, borderBottom: border }}>{i.qty}</td>
                  <td style={{ padding: 10, borderBottom: border }}>{i.lines}</td>
                  <td style={{ padding: 10, borderBottom: border }}>${i.cost.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </main>
  );
}
