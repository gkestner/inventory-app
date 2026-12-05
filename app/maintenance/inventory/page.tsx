import type { CSSProperties } from "react";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";

import LiveInventorySearchField from "@/app/components/LiveInventorySearchField";
import { authOptions } from "@/app/lib/auth";
import { getItemLabelNumberDisplay } from "@/app/lib/item-label-number";
import {
  canViewMaintenanceInventory,
  maintenanceInventoryHref,
  maintenanceInventoryPageSize,
  maintenanceInventoryPath,
  maintenanceInventoryQuery,
  maintenanceInventorySelect,
} from "@/app/lib/maintenance-inventory";
import { loadUserPermissions } from "@/app/lib/permissions";
import { prisma } from "@/app/lib/prisma";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const border = "1px solid var(--border)";
const panel: CSSProperties = { padding: 16, border, borderRadius: 14, background: "var(--surface)" };
const control: CSSProperties = {
  display: "inline-flex", alignItems: "center", justifyContent: "center", minHeight: 48, boxSizing: "border-box",
  padding: "8px 14px", border, borderRadius: 10, fontSize: 16, fontWeight: 800,
  color: "var(--foreground)", background: "var(--surface-2)", textDecoration: "none",
};

export default async function MaintenanceInventoryPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email?.trim().toLowerCase();
  if (!session || !email) redirect("/login");

  const me = await prisma.user.findUnique({ where: { email }, select: { active: true } });
  if (!me?.active) redirect("/login");
  if (!canViewMaintenanceInventory(await loadUserPermissions(session))) redirect("/maintenance");

  const { q, page, where } = maintenanceInventoryQuery(await searchParams);
  const results = await prisma.item.findMany({
    where,
    select: maintenanceInventorySelect,
    orderBy: [{ name: "asc" }, { sku: "asc" }],
    skip: (page - 1) * maintenanceInventoryPageSize,
    take: maintenanceInventoryPageSize + 1,
  });
  const items = results.slice(0, maintenanceInventoryPageSize);

  return (
    <main className="maintenance-stock-page" style={{ maxWidth: 1100, margin: "0 auto", padding: 16, display: "grid", gap: 14, fontSize: 16 }}>
      <style>{`
        .maintenance-stock-page :is(input, button, a):focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
        @media (max-width: 480px) {
          .maintenance-stock-page .maintenance-stock-actions { display: grid !important; grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px), 1fr)); }
        }
      `}</style>
      <header className="sp-module-title">
        <h1 style={{ margin: 0, fontSize: "clamp(24px, 4vw, 34px)" }}>Current Inventory</h1>
        <p className="sp-module-description" style={{ margin: "6px 0 0" }}><strong>Read only.</strong> Look up parts and see how many are on hand.</p>
      </header>

      <form action={maintenanceInventoryPath} method="get" role="search" style={{ ...panel, display: "grid", gap: 10 }}>
        <label htmlFor="part-search" style={{ fontWeight: 800 }}>Part name, part number, SKU, or label number</label>
        <LiveInventorySearchField id="part-search" name="q" defaultValue={q} help
          style={{ ...control, display: "block", width: "100%", minWidth: 0, fontWeight: 500 }} />
        <div className="maintenance-stock-actions" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button type="submit" style={control}>Find parts</button>
          {q ? <a href={maintenanceInventoryPath} style={control}>Clear search</a> : null}
          <a href={maintenanceInventoryHref(q, page)} style={control}>Refresh stock</a>
        </div>
      </form>

      {items.length ? (
        <section aria-label="Inventory results">
        <p style={{ margin: "0 0 8px", fontWeight: 700 }}>
          {items.length} {items.length === 1 ? "part" : "parts"} on this page{q ? <> for <strong>{q}</strong></> : null}
        </p>
        <ul aria-label="Parts and stock quantities" style={{
          listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 12,
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 250px), 1fr))",
        }}>
          {items.map((item) => (
            <li key={item.id} style={{ ...panel, overflowWrap: "anywhere" }}>
              <h2 style={{ margin: "0 0 6px", fontSize: 19 }}>{item.name}</h2>
              <div>SKU: <strong>{item.sku}</strong></div>
              {item.partNumber ? <div>Part number: {item.partNumber}</div> : null}
              <div>Label: {getItemLabelNumberDisplay(item.labelNumber)}</div>
              <div style={{ marginTop: 8 }}>
                <strong style={{ fontSize: 26 }}>{item.onHandQty.toLocaleString("en-US")}</strong> on hand
                {item.onHandQty === 0 ? " (out of stock)" : null}
              </div>
            </li>
          ))}
        </ul>
        </section>
      ) : (
        <p style={{ ...panel, margin: 0 }}>{page > 1 ? "No more parts on this page." :
          q ? "No parts found. Try a shorter name or another part number." : "No active parts are listed."}</p>
      )}

      {page > 1 || results.length > maintenanceInventoryPageSize ? (
        <nav aria-label="Inventory pages" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          {page > 1 ? <a href={maintenanceInventoryHref(q, page - 1)} style={control}>Previous</a> : null}
          <span>Page {page}</span>
          {page < 10_000 && results.length > maintenanceInventoryPageSize ?
            <a href={maintenanceInventoryHref(q, page + 1)} style={control}>Next</a> : null}
        </nav>
      ) : null}
    </main>
  );
}
