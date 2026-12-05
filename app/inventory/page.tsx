import type { CSSProperties } from "react";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";

import LiveInventorySearchField from "@/app/components/LiveInventorySearchField";
import { authOptions } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { loadUserPermissions } from "@/app/lib/permissions";
import { canOpenOfficeInventory, canViewMaintenanceInventory, maintenanceInventoryHref } from "@/app/lib/maintenance-inventory";
import { buildInventorySearchWhere, inventoryParam, inventoryCommentRedirect } from "@/app/lib/inventory-search";
import { getInventoryDemandRecommendations } from "@/app/lib/inventory-demand";
import { isSchemaOrDbNotReadyError } from "@/app/lib/prisma-schema-compat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type SearchParams = Record<string, string | string[] | undefined>;

type InventorySession = {
  user?: {
    email?: string | null;
  } | null;
} | null;

type InventoryCommentRow = {
  itemId: string;
  comment: string;
  updatedAt: Date;
};

type InventoryStatusAggregateRow = {
  itemId: string;
  status: "ORDERED" | "ARRIVED" | "ADDED_TO_INVENTORY";
  _sum: { quantity: number | null };
};

type InventoryCommentDelegate = {
  findMany: (args: unknown) => Promise<InventoryCommentRow[]>;
  upsert: (args: unknown) => Promise<unknown>;
  deleteMany: (args: unknown) => Promise<unknown>;
};

type InventoryOrderAggregateDelegate = {
  groupBy: (args: unknown) => Promise<InventoryStatusAggregateRow[]>;
};

const db = prisma as unknown as {
  inventoryItemComment: InventoryCommentDelegate;
  inventoryOrder: InventoryOrderAggregateDelegate;
};

type SortKey =
  | "updatedAt"
  | "sku"
  | "partNumber"
  | "name"
  | "category"
  | "cost"
  | "price"
  | "taxable"
  | "active"
  | "suggestedMinQty90Day"
  | "suggestedReorderQty90Day";

type RecommendationFilter = "all" | "different" | "same" | "needsReorder";

function toInt(v: string | undefined, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  const x = Math.floor(n);
  return x > 0 ? x : fallback;
}

function parseActiveFilter(v: string | undefined): boolean | null {
  const normalized = (v ?? "").trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  return null;
}

function parseSortKey(v: string | undefined): SortKey {
  switch ((v ?? "").trim()) {
    case "sku":
    case "partNumber":
    case "name":
    case "category":
    case "cost":
    case "price":
    case "taxable":
    case "active":
    case "suggestedMinQty90Day":
    case "suggestedReorderQty90Day":
      return v as SortKey;
    default:
      return "updatedAt";
  }
}

function parseSortDir(v: string | undefined): "asc" | "desc" {
  return (v ?? "").trim().toLowerCase() === "asc" ? "asc" : "desc";
}

function parseRecommendationFilter(v: string | undefined): RecommendationFilter {
  switch ((v ?? "").trim()) {
    case "different":
    case "same":
    case "needsReorder":
      return v as RecommendationFilter;
    default:
      return "all";
  }
}

function compareValues(left: string | number | boolean | Date | null, right: string | number | boolean | Date | null): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  if (left instanceof Date && right instanceof Date) return left.getTime() - right.getTime();
  if (typeof left === "boolean" && typeof right === "boolean") return Number(left) - Number(right);
  if (typeof left === "number" && typeof right === "number") return left - right;
  return String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" });
}

function buildHref(values: Record<string, string | undefined>) {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (!value) continue;
    sp.set(key, value);
  }
  const qs = sp.toString();
  return qs ? `/inventory?${qs}` : "/inventory";
}

async function requireOfficeInventory(searchQuery = ""): Promise<InventorySession> {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  const perms = await loadUserPermissions(session);
  if (!canOpenOfficeInventory(perms)) {
    redirect(canViewMaintenanceInventory(perms) ? maintenanceInventoryHref(searchQuery) : "/");
  }

  return session as InventorySession;
}

async function listInventoryComments(itemIds: string[], userId: string): Promise<InventoryCommentRow[]> {
  if (itemIds.length === 0) return [];

  try {
    return await db.inventoryItemComment.findMany({
      where: { userId, itemId: { in: itemIds } },
      select: { itemId: true, comment: true, updatedAt: true },
    } as unknown);
  } catch (error) {
    if (isSchemaOrDbNotReadyError(error)) return [];
    throw error;
  }
}

export default async function InventoryPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const values = (await searchParams) ?? {};
  const session = await requireOfficeInventory((inventoryParam(values.q) ?? "").trim().slice(0, 120));
  const email = String(session?.user?.email ?? "").trim().toLowerCase();
  const me = email
    ? await prisma.user.findUnique({ where: { email }, select: { id: true, active: true } })
    : null;
  if (!me || !me.active) redirect("/login");

  const sp = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, inventoryParam(value)]));
  const qRaw = (sp.q ?? "").trim().slice(0, 120);
  const commentStatus = sp.commentStatus;
  const activeFilter = parseActiveFilter(sp.active);
  const sort = parseSortKey(sp.sort);
  const dir = parseSortDir(sp.dir);
  const recommendationFilter = parseRecommendationFilter(sp.recommendation);
  const page = toInt(sp.page, 1);
  const perPage = Math.min(200, toInt(sp.perPage, 25));

  const allItems = await prisma.item.findMany({
    where: buildInventorySearchWhere(qRaw, activeFilter),
    select: {
      id: true,
      sku: true,
      partNumber: true,
      vendor: true,
      name: true,
      category: true,
      cost: true,
      price: true,
      taxable: true,
      active: true,
      updatedAt: true,
      onHandQty: true,
      minQty: true,
    },
  });

  const recommendations = allItems.length ? await getInventoryDemandRecommendations({
    itemIds: allItems.map((item) => item.id),
    includeInactive: true,
  }) : [];
  const forecastLabel = recommendations[0]?.forecastLabel ?? "3 months";
  const recommendationMap = new Map(recommendations.map((entry) => [entry.itemId, entry]));

  const filteredItems = allItems.filter((item) => {
    const recommendation = recommendationMap.get(item.id);
    const compareMinQty = recommendation?.compareMinQty ?? true;
    const suggestedMinQty90Day = recommendation?.suggestedMinQty90Day ?? 0;
    const suggestedReorderQty90Day = recommendation?.suggestedReorderQty90Day ?? 0;
    if (recommendationFilter === "different") return compareMinQty && item.minQty !== suggestedMinQty90Day;
    if (recommendationFilter === "same") return compareMinQty && item.minQty === suggestedMinQty90Day;
    if (recommendationFilter === "needsReorder") return suggestedReorderQty90Day > 0;
    return true;
  });

  const sortedItems = [...filteredItems].sort((left, right) => {
    const leftRecommendation = recommendationMap.get(left.id);
    const rightRecommendation = recommendationMap.get(right.id);

    const leftValue = (() => {
      switch (sort) {
        case "sku":
          return left.sku;
        case "partNumber":
          return left.partNumber ?? "";
        case "name":
          return left.name;
        case "category":
          return left.category ?? "";
        case "cost":
          return left.cost ? Number(left.cost) : null;
        case "price":
          return left.price ? Number(left.price) : null;
        case "taxable":
          return left.taxable;
        case "active":
          return left.active;
        case "suggestedMinQty90Day":
          return leftRecommendation?.suggestedMinQty90Day ?? 0;
        case "suggestedReorderQty90Day":
          return leftRecommendation?.suggestedReorderQty90Day ?? 0;
        case "updatedAt":
        default:
          return left.updatedAt;
      }
    })();

    const rightValue = (() => {
      switch (sort) {
        case "sku":
          return right.sku;
        case "partNumber":
          return right.partNumber ?? "";
        case "name":
          return right.name;
        case "category":
          return right.category ?? "";
        case "cost":
          return right.cost ? Number(right.cost) : null;
        case "price":
          return right.price ? Number(right.price) : null;
        case "taxable":
          return right.taxable;
        case "active":
          return right.active;
        case "suggestedMinQty90Day":
          return rightRecommendation?.suggestedMinQty90Day ?? 0;
        case "suggestedReorderQty90Day":
          return rightRecommendation?.suggestedReorderQty90Day ?? 0;
        case "updatedAt":
        default:
          return right.updatedAt;
      }
    })();

    const compared = compareValues(leftValue, rightValue);
    if (compared !== 0) return dir === "asc" ? compared : -compared;
    return left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
  });

  const total = sortedItems.length;
  const pageCount = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, pageCount);
  const pageItems = sortedItems.slice((safePage - 1) * perPage, safePage * perPage);
  const pageItemIds = pageItems.map((item) => item.id);

  async function saveItemCommentAction(formData: FormData) {
    "use server";

    const session = await requireOfficeInventory();
    const email = String(session?.user?.email ?? "").trim().toLowerCase();
    const me = email
      ? await prisma.user.findUnique({ where: { email }, select: { id: true, active: true } })
      : null;
    if (!me || !me.active) redirect("/login");

    const itemId = String(formData.get("itemId") ?? "").trim();
    const comment = String(formData.get("comment") ?? "").trim();
    const returnTo = formData.get("returnTo");

    if (!itemId) redirect(inventoryCommentRedirect(returnTo, "not-saved"));

    try {
      if (!comment) {
        await db.inventoryItemComment.deleteMany({ where: { itemId, userId: me.id } } as unknown);
      } else {
        await db.inventoryItemComment.upsert({
          where: { itemId_userId: { itemId, userId: me.id } },
          update: { comment },
          create: { itemId, userId: me.id, comment },
        } as unknown);
      }
    } catch (error) {
      if (!isSchemaOrDbNotReadyError(error)) throw error;
      redirect(inventoryCommentRedirect(returnTo, "not-saved"));
    }

    revalidatePath("/inventory");
    redirect(inventoryCommentRedirect(returnTo, comment ? "saved" : "cleared"));
  }

  const [statusRows, commentRows] = await Promise.all([
    pageItemIds.length > 0
      ? db.inventoryOrder.groupBy({
          by: ["itemId", "status"],
          where: {
            itemId: { in: pageItemIds },
            status: { in: ["ORDERED", "ARRIVED"] },
          },
          _sum: { quantity: true },
        } as unknown)
      : Promise.resolve([] as InventoryStatusAggregateRow[]),
    listInventoryComments(pageItemIds, me.id),
  ]);

  const itemStatusMap = new Map<string, { ordered: number; arrived: number }>();
  for (const row of statusRows) {
    const current = itemStatusMap.get(row.itemId) ?? { ordered: 0, arrived: 0 };
    const qty = row._sum?.quantity ?? 0;
    if (row.status === "ORDERED") current.ordered += qty;
    if (row.status === "ARRIVED") current.arrived += qty;
    itemStatusMap.set(row.itemId, current);
  }

  const commentMap = new Map(commentRows.map((row) => [row.itemId, row]));
  const advancedActive = activeFilter !== null || sort !== "updatedAt" || dir !== "desc" || recommendationFilter !== "all" || perPage !== 25;
  const currentHref = buildHref({
    q: qRaw || undefined,
    active: activeFilter === null ? undefined : String(activeFilter),
    sort,
    dir,
    recommendation: recommendationFilter === "all" ? undefined : recommendationFilter,
    perPage: String(perPage),
    page: String(safePage),
  });

  const border = "1px solid rgba(128,128,128,0.25)";
  const surface = "var(--background)";
  const fg = "var(--foreground)";
  const card: CSSProperties = { border, borderRadius: 12, padding: 12, background: surface, color: fg };
  const label: CSSProperties = { display: "grid", gap: 6, minWidth: 0, fontSize: 16, fontWeight: 800 };
  const field: CSSProperties = { width: "100%", minWidth: 0, boxSizing: "border-box", padding: "10px 12px", borderRadius: 10, border, background: surface, color: fg, minHeight: 48, fontSize: 16 };
  const btn: CSSProperties = { minHeight: 48, fontSize: 16, boxSizing: "border-box", padding: "10px 14px", borderRadius: 10, border, background: surface, color: fg, fontWeight: 900, textDecoration: "none", whiteSpace: "nowrap" };
  const smallBtn: CSSProperties = { ...btn, padding: "8px 12px" };
  const tabletCard: CSSProperties = { border, borderRadius: 14, padding: 14, background: surface, color: fg, display: "grid", gap: 12 };
  const tabletMetricGrid: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 10 };
  const tabletMetricCard: CSSProperties = { border, borderRadius: 12, padding: "10px 12px", background: "rgba(255,255,255,0.03)", display: "grid", gap: 4 };
  const tabletMetaGrid: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 };
  const tabletMetaCard: CSSProperties = { border, borderRadius: 12, padding: "10px 12px", background: "rgba(255,255,255,0.03)", display: "grid", gap: 4 };

  function renderCommentForm(itemId: string, itemName: string, comment: InventoryCommentRow | undefined, compact = false) {
    return (
      <form action={saveItemCommentAction} style={{ display: "grid", gap: 8 }}>
        <input type="hidden" name="itemId" value={itemId} />
        <input type="hidden" name="returnTo" value={currentHref} />
        <textarea
          name="comment"
          aria-label={"My note for " + itemName}
          defaultValue={comment?.comment ?? ""}
          placeholder="Type a note about this item"
          style={{ ...field, minHeight: compact ? 92 : 72, resize: "vertical" }}
        />
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ fontSize: 11, opacity: 0.72 }}>
            {comment ? `Updated ${comment.updatedAt.toLocaleString()}` : "Saved per item for your account"}
          </div>
          <button type="submit" style={smallBtn}>Save my note</button>
        </div>
      </form>
    );
  }

  return (
    <main className="inventory-page" style={{ padding: 16 }}>
      <style>{`
        .inventory-shell {
          width: 100%;
          max-width: 1400px;
          margin: 0 auto;
          display: grid;
          gap: 12px;
        }

        .inventory-header {
          display: flex;
          gap: 10px;
          align-items: center;
          flex-wrap: wrap;
        }

        .inventory-search-row, .inventory-advanced-fields { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr)); align-items: end; }
        .inventory-search-row { grid-template-columns: minmax(0, 1fr) auto auto; }
        .inventory-primary { background: #075766 !important; color: #fff !important; border-color: #075766 !important; }
        .inventory-page :is(input, select, textarea, button, a, summary):focus-visible { outline: 3px solid var(--foreground); outline-offset: 3px; }
        .inventory-page summary { min-height: 48px; padding-block: 12px; box-sizing: border-box; cursor: pointer; font-size: 16px; font-weight: 800; }
        .inventory-card-list article { overflow-wrap: anywhere; }
        .inventory-table-view {
          display: block;
        }

        .inventory-card-list {
          display: none;
        }

        .inventory-pagination {
          display: flex;
          gap: 10px;
          justify-content: flex-end;
        }

        @media (max-width: 1100px) {
          .inventory-table-view {
            display: none;
          }

          .inventory-card-list {
            display: grid;
            gap: 12px;
            padding: 12px;
          }

          .inventory-pagination {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            justify-content: stretch !important;
          }

          .inventory-pagination > a {
            text-align: center;
            justify-content: center;
          }
        }

        @media (max-width: 760px) {
          .inventory-search-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
          .inventory-search-row > label { grid-column: 1 / -1; }
          .inventory-header-home {
            width: 100%;
            margin-left: 0 !important;
          }

          .inventory-card-head {
            flex-direction: column;
            align-items: flex-start !important;
          }

          .inventory-card-meta {
            grid-template-columns: minmax(0, 1fr) !important;
          }
        }
      `}</style>

      <div className="inventory-shell">
        <div className="inventory-header">
          <h1 className="sp-route-title" style={{ margin: 0, fontSize: 30, fontWeight: 900 }}>Inventory</h1>
          <p style={{ margin: 0, fontSize: 16 }}>Find a part and see how many are in stock.</p>
          <div className="inventory-header-home" style={{ marginLeft: "auto" }}>
            <Link href="/" style={{ ...btn, display: "inline-flex", alignItems: "center" }}>Home</Link>
          </div>
        </div>

        {commentStatus === "saved" || commentStatus === "cleared" || commentStatus === "not-saved" ? (
          <p role={commentStatus === "not-saved" ? "alert" : "status"} style={card}>
            {commentStatus === "not-saved" ? "Your note was not saved. Please try again or contact the office." : commentStatus === "cleared" ? "Your note was cleared." : "Your note was saved."}
          </p>
        ) : null}
        <form method="GET" role="search" aria-label="Find inventory parts" style={{ ...card, display: "grid", gap: 8 }}>
          <div className="inventory-search-row">
            <label style={label}>
              Part name, part number, or SKU
              <LiveInventorySearchField name="q" defaultValue={qRaw} placeholder="Example: oven, 369" help style={field} />
            </label>
            <button type="submit" className="inventory-primary" style={btn}>Find parts</button>
            <Link href="/inventory" style={{ ...btn, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>Clear</Link>
          </div>
          <details open={advancedActive}>
            <summary>More filters {advancedActive ? "(in use)" : ""}</summary>
            <div className="inventory-advanced-fields">
          <label style={label}>
            Item status
            <select name="active" defaultValue={activeFilter === null ? "all" : String(activeFilter)} style={field}>
              <option value="all">All</option>
              <option value="true">Active</option>
              <option value="false">Archived</option>
            </select>
          </label>
          <label style={label}>
            Sort
            <select name="sort" defaultValue={sort} style={field}>
              <option value="updatedAt">Updated</option>
              <option value="sku">SKU</option>
              <option value="partNumber">Part #</option>
              <option value="name">Name</option>
              <option value="category">Category</option>
              <option value="taxable">Taxable</option>
              <option value="active">Active</option>
              <option value="suggestedMinQty90Day">Suggested Min (Next {forecastLabel})</option>
              <option value="suggestedReorderQty90Day">Suggested Reorder (Next {forecastLabel})</option>
            </select>
          </label>
          <label style={label}>
            Sort direction
            <select name="dir" defaultValue={dir} style={field}>
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </label>
          <label style={label}>
            Recommendation
            <select name="recommendation" defaultValue={recommendationFilter} style={field}>
              <option value="all">All</option>
              <option value="different">Min differs from suggested</option>
              <option value="same">Min matches suggested</option>
              <option value="needsReorder">Needs reorder</option>
            </select>
          </label>
          <label style={label}>
            Results per page
            <select name="perPage" defaultValue={String(perPage)} style={field}>
              <option value="10">10</option>
              <option value="25">25</option>
              <option value="50">50</option>
              <option value="100">100</option>
              <option value="200">200</option>
            </select>
          </label>
            </div>
            <button type="submit" style={{ ...btn, marginTop: 12 }}>Apply filters</button>
          </details>
        </form>

        <div style={{ ...card, padding: 0, overflow: "hidden" }}>
          <div style={{ padding: 12, borderBottom: border, fontSize: 16 }}>
            {total.toLocaleString()} results • page {safePage} / {pageCount}
          </div>
          <div className="inventory-table-view" style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {["SKU", "Part #", "Vendor", "Name", "Category", "In Stock", "Ordered", "Arrived", "Min", `Suggested Min (Next ${forecastLabel})`, "Active", "My Comment", "Updated"].map((h) => (
                    <th key={h} style={{ textAlign: "left", padding: 10, borderBottom: border, whiteSpace: "nowrap", fontSize: 13 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageItems.map((item) => {
                  const recommendation = recommendationMap.get(item.id);
                  const statusCounts = itemStatusMap.get(item.id) ?? { ordered: 0, arrived: 0 };
                  const comment = commentMap.get(item.id);
                  return (
                    <tr key={item.id}>
                      <td style={{ padding: 10, borderBottom: border, whiteSpace: "nowrap", fontWeight: 800 }}>{item.sku}</td>
                      <td style={{ padding: 10, borderBottom: border, whiteSpace: "nowrap" }}>{item.partNumber ?? "—"}</td>
                      <td style={{ padding: 10, borderBottom: border, whiteSpace: "nowrap" }}>{item.vendor ?? "—"}</td>
                      <td style={{ padding: 10, borderBottom: border }}>{item.name}</td>
                      <td style={{ padding: 10, borderBottom: border }}>{item.category ?? "—"}</td>
                      <td style={{ padding: 10, borderBottom: border, whiteSpace: "nowrap", fontWeight: 800 }}>{item.onHandQty.toLocaleString()}</td>
                      <td style={{ padding: 10, borderBottom: border, whiteSpace: "nowrap" }}>{statusCounts.ordered.toLocaleString()}</td>
                      <td style={{ padding: 10, borderBottom: border, whiteSpace: "nowrap" }}>{statusCounts.arrived.toLocaleString()}</td>
                      <td style={{ padding: 10, borderBottom: border, whiteSpace: "nowrap" }}>{item.minQty.toLocaleString()}</td>
                      <td style={{ padding: 10, borderBottom: border, whiteSpace: "nowrap" }}>{(recommendation?.suggestedMinQty90Day ?? 0).toLocaleString()}</td>
                      <td style={{ padding: 10, borderBottom: border, whiteSpace: "nowrap" }}>{item.active ? "Yes" : "No"}</td>
                      <td style={{ padding: 10, borderBottom: border, minWidth: 280 }}>
                        {renderCommentForm(item.id, item.name, comment)}
                      </td>
                      <td style={{ padding: 10, borderBottom: border, whiteSpace: "nowrap", fontSize: 12, opacity: 0.84 }}>{item.updatedAt.toLocaleString()}</td>
                    </tr>
                  );
                })}
                {pageItems.length === 0 ? (
                  <tr>
                    <td colSpan={13} style={{ padding: 16, opacity: 0.76 }}>No inventory items matched your filters.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <div className="inventory-card-list">
            {pageItems.length === 0 ? (
              <div style={{ padding: 4, opacity: 0.76 }}>No inventory items matched your filters.</div>
            ) : null}

            {pageItems.map((item) => {
              const recommendation = recommendationMap.get(item.id);
              const statusCounts = itemStatusMap.get(item.id) ?? { ordered: 0, arrived: 0 };
              const comment = commentMap.get(item.id);
              const metaLine = [item.partNumber ? `Part # ${item.partNumber}` : null, item.vendor ? `Vendor ${item.vendor}` : null, item.category ?? null]
                .filter(Boolean)
                .join(" • ");

              return (
                <article key={item.id} style={tabletCard}>
                  <div className="inventory-card-head" style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
                    <div style={{ display: "grid", gap: 4 }}>
                      <div style={{ fontSize: 16, fontWeight: 800 }}>SKU: {item.sku}</div>
                      <div style={{ fontSize: 22, fontWeight: 900, lineHeight: 1.25 }}>{item.name}</div>
                      {metaLine ? <div style={{ fontSize: 16, lineHeight: 1.45 }}>{metaLine}</div> : null}
                    </div>

                    <div
                      style={{
                        padding: "6px 10px",
                        borderRadius: 999,
                        border,
                        background: item.active ? "rgba(11, 107, 115, 0.12)" : "rgba(128,128,128,0.14)",
                        fontSize: 12,
                        fontWeight: 900,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {item.active ? "Active" : "Archived"}
                    </div>
                  </div>

                  <div style={{ ...tabletMetricCard, border: "2px solid currentColor" }}>
                    <span style={{ fontSize: 16, fontWeight: 800 }}>In stock</span>
                    <strong style={{ fontSize: 26 }}>{item.onHandQty.toLocaleString()}</strong>
                  </div>
                  <details>
                    <summary>Order details and my note</summary>
                  <div style={tabletMetricGrid}>
                    {[
                      ["Ordered", statusCounts.ordered.toLocaleString()],
                      ["Arrived", statusCounts.arrived.toLocaleString()],
                      ["Minimum stock", item.minQty.toLocaleString()],
                      [`Suggested Min (Next ${forecastLabel})`, (recommendation?.suggestedMinQty90Day ?? 0).toLocaleString()],
                    ].map(([title, value]) => (
                      <div key={`${item.id}-${title}`} style={tabletMetricCard}>
                        <div style={{ fontSize: 11, fontWeight: 900, opacity: 0.7, textTransform: "uppercase", letterSpacing: 0.2 }}>{title}</div>
                        <div style={{ fontSize: 18, fontWeight: 900 }}>{value}</div>
                      </div>
                    ))}
                  </div>

                  <div className="inventory-card-meta" style={tabletMetaGrid}>
                    <div style={tabletMetaCard}>
                      <div style={{ fontSize: 11, fontWeight: 900, opacity: 0.7, textTransform: "uppercase", letterSpacing: 0.2 }}>Vendor</div>
                      <div style={{ fontSize: 14, fontWeight: 800 }}>{item.vendor ?? "—"}</div>
                    </div>
                    <div style={tabletMetaCard}>
                      <div style={{ fontSize: 11, fontWeight: 900, opacity: 0.7, textTransform: "uppercase", letterSpacing: 0.2 }}>Updated</div>
                      <div style={{ fontSize: 14, fontWeight: 800 }}>{item.updatedAt.toLocaleString()}</div>
                    </div>
                  </div>

                  <div style={{ display: "grid", gap: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 900, opacity: 0.78 }}>My Comment</div>
                    {renderCommentForm(item.id, item.name, comment, true)}
                  </div>
                  </details>
                </article>
              );
            })}
          </div>
        </div>

        <nav className="inventory-pagination" aria-label="Inventory results pages">
          {safePage > 1 ? <Link
            href={buildHref({ ...Object.fromEntries(new URLSearchParams(currentHref.split("?")[1])), page: String(safePage - 1) })}
            style={{ ...btn, display: "inline-flex", alignItems: "center" }}
          >Previous page</Link> : null}
          {safePage < pageCount ? <Link
            href={buildHref({ ...Object.fromEntries(new URLSearchParams(currentHref.split("?")[1])), page: String(safePage + 1) })}
            style={{ ...btn, display: "inline-flex", alignItems: "center" }}
          >Next page</Link> : null}
        </nav>
      </div>
    </main>
  );
}
