import type { CSSProperties } from "react";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";

import LiveInventorySearchField from "@/app/components/LiveInventorySearchField";
import { authOptions } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { Permission } from "@prisma/client";
import { catalogStockFilter, catalogStockState, matchesCatalogStock } from "@/app/lib/catalog-stock";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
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

async function requireOfficeInventory(searchQuery = "") {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  const perms = await loadUserPermissions(session);
  if (!canOpenOfficeInventory(perms)) {
    redirect(canViewMaintenanceInventory(perms) ? maintenanceInventoryHref(searchQuery) : "/");
  }

  return { session: session as InventorySession, perms };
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
  const { session, perms } = await requireOfficeInventory((inventoryParam(values.q) ?? "").trim().slice(0, 120));
  const canViewOrderReport = perms.allowAll || hasAnyPermission(perms, [Permission.ADMIN_VIEW_ITEMS, Permission.ADMIN_EDIT_ITEMS]);
  const email = String(session?.user?.email ?? "").trim().toLowerCase();
  const me = email
    ? await prisma.user.findUnique({ where: { email }, select: { id: true, active: true } })
    : null;
  if (!me || !me.active) redirect("/login");

  const sp = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, inventoryParam(value)]));
  const qRaw = (sp.q ?? "").trim().slice(0, 120);
  const commentStatus = sp.commentStatus;
  const activeFilter = parseActiveFilter(sp.active);
  const stockFilter = catalogStockFilter(sp.stock);
  const sort = parseSortKey(sp.sort);
  const dir = parseSortDir(sp.dir);
  const recommendationFilter = parseRecommendationFilter(sp.recommendation);
  const page = toInt(sp.page, 1);
  const perPage = Math.min(200, toInt(sp.perPage, 25));

  const matchingItems = await prisma.item.findMany({
    where: buildInventorySearchWhere(qRaw, activeFilter),
    select: {
      id: true,
      sku: true,
      partNumber: true,
      vendor: true,
      name: true,
      category: true,
      manufacturer: true,
      orderFrom: true,
      cost: true,
      price: true,
      taxable: true,
      active: true,
      updatedAt: true,
      onHandQty: true,
      minQty: true,
    },
  });

  const allItems = matchingItems.filter((item) => matchesCatalogStock(item, stockFilter));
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

    const { session } = await requireOfficeInventory();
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
    stock: stockFilter === "all" ? undefined : stockFilter,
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
  const currentParams = Object.fromEntries(new URLSearchParams(currentHref.split("?")[1]));
  const viewLinks = [
    { label: "All stock", stock: undefined, active: undefined, selected: stockFilter === "all" && activeFilter === null },
    { label: "Out of stock", stock: "out", active: "true", selected: stockFilter === "out" && activeFilter !== false },
    { label: "Below minimum", stock: "low", active: "true", selected: stockFilter === "low" && activeFilter !== false },
    { label: "Archived", stock: undefined, active: "false", selected: stockFilter === "all" && activeFilter === false },
  ];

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
    <main className="inventory-page sp-stock-workspace" style={{ padding: "clamp(12px, 2.5vw, 24px)" }}>
      <div className="sp-stock-shell">
        <header className="sp-stock-header">
          <div>
            <span className="sp-stock-kicker">Office · Parts &amp; supplies</span>
            <h1>Inventory</h1>
            <p>Find parts, check stock and see what’s on order.</p>
          </div>
          <nav className="sp-stock-links" aria-label="Inventory shortcuts">
            <Link href="/admin/items" className="sp-stock-control">Item Catalog</Link>
            {canViewOrderReport ? <Link href="/admin/reports/needs-ordering" className="sp-stock-control">Needs Ordering</Link> : null}
          </nav>
        </header>

        {commentStatus === "saved" || commentStatus === "cleared" || commentStatus === "not-saved" ? (
          <p role={commentStatus === "not-saved" ? "alert" : "status"} style={card}>
            {commentStatus === "not-saved" ? "Your note was not saved. Please try again or contact the office." : commentStatus === "cleared" ? "Your note was cleared." : "Your note was saved."}
          </p>
        ) : null}
        <form method="GET" role="search" aria-label="Find inventory parts" style={{ ...card, display: "grid", gap: 8 }}>
          <div className="sp-stock-search">
            <label style={label}>
              Part name, part number, or SKU
              <LiveInventorySearchField name="q" defaultValue={qRaw} placeholder="Example: oven, 369" help style={field} />
            </label>
            <button type="submit" className="sp-stock-primary" style={btn}>Find parts</button>
            <Link href="/inventory" style={{ ...btn, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>Clear</Link>
          </div>
          <details className="sp-stock-filter" open={advancedActive && stockFilter === "all"}>
            <summary>More filters {advancedActive ? "(in use)" : ""}</summary>
            <div className="sp-stock-filter-fields">
          <label style={label}>
            Item status
            <select name="active" defaultValue={activeFilter === null ? "all" : String(activeFilter)} style={field}>
              <option value="all">All</option>
              <option value="true">Active</option>
              <option value="false">Archived</option>
            </select>
          </label>
          <label style={label}>
            Stock level
            <select name="stock" defaultValue={stockFilter} style={field}>
              <option value="all">All stock</option>
              <option value="out">Out of stock / check count</option>
              <option value="low">Below minimum</option>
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

        <nav className="sp-stock-tabs" aria-label="Stock filters">
          {viewLinks.map(({ label: name, stock, active, selected }) => (
            <Link key={name} aria-current={selected ? "page" : undefined}
              href={buildHref({ ...currentParams, stock, active, page: undefined })}>{name}</Link>
          ))}
        </nav>

        <section className="sp-stock-card" aria-label="Inventory search results">
          <div className="sp-stock-results" role="status">
            <strong>{total.toLocaleString()} {total === 1 ? "item" : "items"}</strong>
            {qRaw ? <span>Matching “{qRaw}”</span> : null}
            <span className="sp-stock-page-number">Page {safePage} of {pageCount}</span>
          </div>
          <div className="sp-stock-list">
            {pageItems.length === 0 ? (
              <div className="sp-stock-empty">
                <strong>No parts match this view.</strong>
                <p>Try a shorter part number, a supplier, or clear the filters.</p>
                <Link href="/inventory" className="sp-stock-control">Reset inventory view</Link>
              </div>
            ) : null}
            {pageItems.map((item) => {
              const recommendation = recommendationMap.get(item.id);
              const pending = itemStatusMap.get(item.id) ?? { ordered: 0, arrived: 0 };
              const comment = commentMap.get(item.id);
              const status = catalogStockState(item);
              return (
                <article className="sp-stock-item" key={item.id}>
                  <div className="sp-stock-identity">
                    <h2>{item.name}</h2>
                    <div className="sp-stock-meta">
                      {item.partNumber ? <span>Part <strong>{item.partNumber}</strong></span> : null}
                      <span>SKU <strong>{item.sku}</strong></span>
                    </div>
                  </div>
                  <div className="sp-stock-metrics">
                    <div><span>On hand</span><strong>{item.onHandQty.toLocaleString()}</strong></div>
                    <div><span>Minimum</span><strong>{item.minQty.toLocaleString()}</strong></div>
                  </div>
                  <div className="sp-stock-at-glance">
                    <span className="sp-stock-badge" data-tone={status.tone}>{status.label}</span>
                    {item.orderFrom?.trim() || item.manufacturer?.trim() ? (
                      <small>{item.orderFrom?.trim() || item.manufacturer?.trim()}</small>
                    ) : null}
                  </div>
                  <details className="sp-stock-details">
                    <summary>Details &amp; my note{comment ? <span className="sp-stock-note-dot" aria-label="Saved note"> •</span> : null}</summary>
                    <div className="sp-stock-detail-panel">
                      <dl>
                        <div><dt>On order</dt><dd>{pending.ordered.toLocaleString()}</dd></div>
                        <div><dt>Arrived, not stocked</dt><dd>{pending.arrived.toLocaleString()}</dd></div>
                        <div><dt>Suggested min ({forecastLabel})</dt><dd>{(recommendation?.suggestedMinQty90Day ?? 0).toLocaleString()}</dd></div>
                        <div><dt>Manufacturer</dt><dd>{item.manufacturer || "—"}</dd></div>
                        <div><dt>Category</dt><dd>{item.category || "—"}</dd></div>
                        <div><dt>Vendor</dt><dd>{item.vendor === "AMERICAN_PLUS" ? "American Plus" : "Success Plus"}</dd></div>
                        <div><dt>Updated</dt><dd>{item.updatedAt.toLocaleString()}</dd></div>
                      </dl>
                      {renderCommentForm(item.id, item.name, comment, true)}
                    </div>
                  </details>
                </article>
              );
            })}
          </div>
        </section>

        <nav className="sp-stock-pagination" aria-label="Inventory results pages">
          {safePage > 1 ? <Link
            href={buildHref({ ...currentParams, page: String(safePage - 1) })}
            style={{ ...btn, display: "inline-flex", alignItems: "center" }}
          >Previous page</Link> : null}
          {safePage < pageCount ? <Link
            href={buildHref({ ...currentParams, page: String(safePage + 1) })}
            style={{ ...btn, display: "inline-flex", alignItems: "center" }}
          >Next page</Link> : null}
        </nav>
      </div>
    </main>
  );
}
