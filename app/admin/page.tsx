import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { InvoiceVendor } from "@prisma/client";
import { authOptions } from "@/app/lib/auth";
import { ADMIN_ENTRY_PERMISSIONS } from "@/app/lib/admin-access";
import { loadUserPermissions } from "@/app/lib/permissions";
import { prisma } from "@/app/lib/prisma";
import AdminToolDirectory from "./components/AdminToolDirectory";
import { attentionPermissions, getAdminTools, permitsTool } from "./components/admin-tool-catalog";
import DashboardCards, { type DashboardMetric } from "./components/DashboardCards";
import { dashboardMetricPermissions } from "./components/dashboard-access";
import { allowedDashboardCards, dashboardPreferenceKey, normalizeDashboardCards, summarizePendingInvoices, type DashboardCard, type MetricId } from "./components/dashboard-cards";
import { reviewInvoicesForWindow } from "./invoices/actions";
import styles from "./components/admin-home.module.css";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type DashboardIcon = "inventory" | "reports" | "users" | "settings" | "wrench" | "clipboard" | "alert" | "chevron";

function Icon({ name }: { name: DashboardIcon }) {
  const paths: Record<DashboardIcon, string> = {
    inventory: "M3 7.5 12 3l9 4.5v9L12 21l-9-4.5v-9ZM3 7.5l9 4.5 9-4.5M12 12v9M7.5 5.25l9 4.5",
    reports: "M3 21h18M6 17v-4m6 4V9m6 8V4",
    users: "M15 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-3-3.87M13 3.13a4 4 0 0 1 0 7.75M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
    settings: "m9 3-.5 2.4-2 .9-2.1-.8-2 3.4 1.7 1.6v3l-1.7 1.6 2 3.4 2.1-.8 2 .9L9 21h4l.5-2.4 2-.9 2.1.8 2-3.4-1.7-1.6v-3l1.7-1.6-2-3.4-2.1.8-2-.9L13 3H9Zm5.5 9a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z",
    wrench: "M14 7a5 5 0 0 1 6-4l-3 3 1 3 3 1 3-3a5 5 0 0 1-6 6L9 22a2.1 2.1 0 1 1-3-3l9-9",
    clipboard: "M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M9 3h6v5H9zM8 12h8m-8 4h8",
    alert: "M12 3 2 21h20L12 3Zm0 7v4m0 3v.1",
    chevron: "m9 5 7 7-7 7",
  };
  return <svg aria-hidden="true" focusable="false" viewBox={name === "wrench" ? "0 0 26 26" : "0 0 24 24"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

type AttentionLink = { title: string; detail: string; href: string; icon: DashboardIcon; count?: number | null };

function AttentionRows({ rows }: { rows: AttentionLink[] }) {
  return (
    <ul className={styles.attentionList}>
      {rows.map(({ title, detail, href, icon, count }) => (
        <li key={href}>
          <Link href={href} className={styles.attentionLink} prefetch={false} title={detail}>
            <span className={styles.rowIcon}><Icon name={icon} /></span>
            <strong className={styles.attentionCopy}>{title}</strong>
            {count === undefined ? (
              <span className={styles.attentionCount}>View report</span>
            ) : (
              <span className={styles.attentionCount} data-state={count === null ? "unknown" : count ? "open" : "clear"} aria-label={count === null ? "Count unavailable" : `${count} waiting`}>
                {count === null ? "Unavailable" : count.toLocaleString("en-US")}
              </span>
            )}
            <span className={styles.attentionArrow}><Icon name="chevron" /></span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const quickDestinations = [
  { title: "Inventory", href: "/admin/items", icon: "inventory" },
  { title: "Reports", href: "/admin/reports", icon: "reports" },
  { title: "Users & Access", href: "/admin/users", icon: "users" },
  { title: "Settings", href: "/settings", icon: "settings" },
] as const;

export default async function AdminHomePage({
  searchParams,
}: { searchParams?: Promise<{ tool?: string | string[] }> }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  const perms = await loadUserPermissions(session);
  if (!permitsTool(perms, ADMIN_ENTRY_PERMISSIONS)) redirect("/");

  const params = (await searchParams) ?? {};
  const initialQuery = String(Array.isArray(params.tool) ? params.tool[0] ?? "" : params.tool ?? "").slice(0, 100);
  const tools = getAdminTools(perms);
  const queueDefinitions: (Omit<AttentionLink, "count"> & { id: MetricId; primary: boolean; allowed: boolean; count?: () => Promise<number> })[] = [
    {
      id: "maintenance-requests",
      title: "Open maintenance requests",
      detail: "Store requests still open in the maintenance queue.",
      icon: "wrench",
      primary: true,
      href: "/admin/maintenance-requests",
      allowed: permitsTool(perms, attentionPermissions.requests),
      count: () => prisma.maintenanceRequest.count({ where: { status: "OPEN" } }),
    },
    {
      id: "work-order-review",
      title: "Work orders to review",
      detail: "Work orders that have been submitted but not finalized.",
      icon: "clipboard",
      primary: true,
      href: "/admin/work-orders?status=SUBMITTED",
      allowed: permitsTool(perms, attentionPermissions.workOrders),
      count: () => prisma.workOrder.count({ where: { status: "SUBMITTED" } }),
    },
    {
      id: "parts-to-order",
      title: "Parts to Order",
      detail: "Review stock shortages after pending orders are counted, plus recent requests to order more.",
      icon: "inventory",
      primary: true,
      href: "/admin/reports/needs-ordering",
      allowed: permitsTool(perms, attentionPermissions.inventory),
      // The report reconciles pending orders and recent tech requests; only run it when opened.
    },
    {
      id: "parts-receiving",
      title: "Arrived parts to receive",
      detail: "Delivered orders still waiting to be added to stock.",
      icon: "inventory",
      primary: false,
      href: "/admin/inventory-receiving",
      allowed: permitsTool(perms, attentionPermissions.inventory),
      count: () => prisma.inventoryOrder.count({ where: { status: "ARRIVED" } }),
    },
    {
      id: "inventory-alerts",
      title: "Open inventory alerts",
      detail: "Unresolved stock alerts and requests to order more.",
      icon: "alert",
      primary: false,
      href: "/admin/inventory-alerts?status=open",
      allowed: permitsTool(perms, attentionPermissions.inventory),
      count: () => prisma.inventoryAlert.count({ where: { resolvedAt: null } }),
    },
    {
      id: "parts-tickets",
      title: "Open parts tickets",
      detail: "Checkout tickets that have not been invoiced or voided.",
      icon: "clipboard",
      primary: false,
      href: "/admin/maintenance-tickets?status=OPEN",
      allowed: permitsTool(perms, attentionPermissions.tickets),
      count: () => prisma.partsCheckoutTicket.count({ where: { status: "OPEN" } }),
    },
  ];
  const attention = queueDefinitions.filter(({ allowed }) => allowed);

  const available = dashboardMetricPermissions(perms);
  const shortcuts = tools.map(({ href, title }) => ({ href, title }));
  const defaults: DashboardCard[] = available.has("pending-invoices") ? [{ type: "metric", id: "pending-invoices" }] : [];
  const [tallies, preferences] = await Promise.all([
    Promise.allSettled(attention.map(({ count }) => Promise.resolve().then(() => count?.()))),
    Promise.resolve().then(() => perms.userId
      ? prisma.user.findUnique({ where: { id: perms.userId }, select: { uiPreferences: true } })
      : null).catch(() => undefined),
  ]);
  const pref = preferences?.uiPreferences;
  const saved = pref && typeof pref === "object" && !Array.isArray(pref) ? normalizeDashboardCards(pref[dashboardPreferenceKey]) : null;
  const cards = allowedDashboardCards(saved ?? defaults, available, new Set(shortcuts.map(({ href }) => href)));
  const metrics: Partial<Record<MetricId, DashboardMetric>> = {};
  for (const [index, queue] of attention.entries()) {
    const tally = tallies[index];
    const count = tally.status === "fulfilled" ? tally.value : null;
    metrics[queue.id] = {
      title: queue.title, href: queue.href, detail: queue.detail, unavailable: count === null,
      stats: typeof count === "number" ? [{ label: "Waiting", value: count.toLocaleString("en-US") }] : undefined,
    };
  }
  if (cards.some((card) => card.type === "metric" && card.id === "pending-invoices")) {
    const invoice: DashboardMetric = {
      title: "Pending Invoices",
      href: "/admin/invoices/review",
      detail: "All dates and both vendors. One pending invoice per store and vendor.",
    };
    try {
      const review = await reviewInvoicesForWindow({ vendor: InvoiceVendor.SUCCESS_PLUS, invoiceDate: new Date() });
      const totals = summarizePendingInvoices(review.groups);
      const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
      invoice.stats = [
        { label: "Pending invoices", value: totals.invoiceCount.toLocaleString("en-US") },
        { label: "Parts from checkout", value: totals.partQuantity.toLocaleString("en-US") },
        ...(totals.manualQuantity ? [{ label: "Manual line units", value: totals.manualQuantity.toLocaleString("en-US") }] : []),
        { label: "Subtotal", value: money(totals.subtotal) },
        { label: "Tax", value: money(totals.tax) },
        { label: "Total incl. tax", value: money(totals.total) },
      ];
    } catch {
      invoice.unavailable = true;
    }
    metrics["pending-invoices"] = invoice;
  }
  const rows = attention.map(({ title, detail, href, icon, primary }, index) => {
    const tally = tallies[index];
    return { title, detail, href, icon, primary, count: tally.status === "fulfilled" ? tally.value : null };
  });
  const primaryRows = rows.filter(({ primary }) => primary);
  const secondaryRows = rows.filter(({ primary }) => !primary);
  // A report shortcut alone should not hide the viewer's existing count queues.
  const hasCountedPrimary = primaryRows.some(({ count }) => count !== undefined);
  const featuredRows = hasCountedPrimary ? primaryRows : [...primaryRows, ...secondaryRows];
  const otherRows = hasCountedPrimary ? secondaryRows : [];
  const waitingQueues = otherRows.filter(({ count }) => typeof count === "number" && count > 0).length;
  const unknownQueues = otherRows.filter(({ count }) => count === null).length;
  const quickTools = quickDestinations.filter(({ href }) => tools.some((tool) => tool.href === href));
  const workspaces = tools.filter(({ group }) => group === "Workspaces");

  return (
    <main className={styles.home} data-admin-dashboard-root>
      <header className={styles.hero}>
        <p>Operations{perms.allowAll ? " / All stores" : ""}</p>
        <h1>Admin Dashboard</h1>
        <span>Review what needs attention and get to the tools you use most.</span>
      </header>

      <div className={styles.overview} data-has-shortcuts={quickTools.length > 0}>
        <section className={styles.attention} aria-labelledby="admin-attention-title">
          <h2 id="admin-attention-title">Needs Attention</h2>
          {featuredRows.length ? (
            <AttentionRows rows={featuredRows} />
          ) : <p className={styles.empty}>No attention queues are assigned to your account. Your tools are listed below.</p>}
          {!!otherRows.length && (
            <details className={styles.otherQueues}>
              <summary>
                Other attention queues <span>({otherRows.length})</span>
                {waitingQueues > 0 && <span className={styles.queueStatus} data-state="open">{waitingQueues} with work waiting</span>}
                {unknownQueues > 0 && <span className={styles.queueStatus}>{unknownQueues} {unknownQueues === 1 ? "count unavailable" : "counts unavailable"}</span>}
              </summary>
              <AttentionRows rows={otherRows} />
            </details>
          )}
        </section>

        {!!quickTools.length && (
          <nav aria-label="Admin quick links" className={styles.quickPanel}>
            <h2>Quick Access</h2>
            <div className={styles.quickTools}>
              {quickTools.map(({ title, href, icon }) => (
                <Link key={href} href={href} className={styles.quickTool} prefetch={false}>
                  <Icon name={icon} />
                  <span>{title}</span>
                </Link>
              ))}
            </div>
          </nav>
        )}
      </div>

      <DashboardCards cards={cards} available={[...available]} metrics={metrics} shortcuts={shortcuts} canEdit={!!preferences && !!perms.userId} />

      {!!workspaces.length && (
        <nav aria-label="Workspaces" className={styles.workspaceRow}>
          <span className={styles.workspaceLabel}>Workspaces</span>
          {workspaces.map(({ title, href, description }) => (
            <Link key={href} href={href} className={styles.workspaceLink} prefetch={false} title={description}>{title.replace(/ Workspace$/, "")} <span aria-hidden="true">›</span></Link>
          ))}
        </nav>
      )}

      <AdminToolDirectory key={initialQuery} tools={tools} initialQuery={initialQuery} />
    </main>
  );
}
