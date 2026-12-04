import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { Role } from "@prisma/client";
import { authOptions } from "@/app/lib/auth";
import { ADMIN_ENTRY_PERMISSIONS } from "@/app/lib/admin-access";
import { loadUserPermissions } from "@/app/lib/permissions";
import { prisma } from "@/app/lib/prisma";
import AdminToolDirectory from "./components/AdminToolDirectory";
import { attentionPermissions, getAdminTools, permitsTool } from "./components/admin-tool-catalog";
import styles from "./components/admin-home.module.css";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function AdminHomePage({
  searchParams,
}: { searchParams?: Promise<{ tool?: string | string[] }> }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  const perms = await loadUserPermissions(session);
  if (session.user?.role !== Role.ADMIN && !permitsTool(perms, ADMIN_ENTRY_PERMISSIONS)) redirect("/");

  const params = (await searchParams) ?? {};
  const initialQuery = String(Array.isArray(params.tool) ? params.tool[0] ?? "" : params.tool ?? "").slice(0, 100);
  const tools = getAdminTools(perms);
  const attention = [
    {
      title: "Arrived parts to receive",
      detail: "Delivered orders still waiting to be added to stock.",
      href: "/admin/inventory-receiving",
      allowed: permitsTool(perms, attentionPermissions.inventory),
      count: () => prisma.inventoryOrder.count({ where: { status: "ARRIVED" } }),
    },
    {
      title: "Open inventory alerts",
      detail: "Unresolved stock alerts and requests to order more.",
      href: "/admin/inventory-alerts?status=open",
      allowed: permitsTool(perms, attentionPermissions.inventory),
      count: () => prisma.inventoryAlert.count({ where: { resolvedAt: null } }),
    },
    {
      title: "Submitted work orders",
      detail: "Work orders that have been submitted but not finalized.",
      href: "/admin/work-orders?status=SUBMITTED",
      allowed: permitsTool(perms, attentionPermissions.workOrders),
      count: () => prisma.workOrder.count({ where: { status: "SUBMITTED" } }),
    },
    {
      title: "Open maintenance requests",
      detail: "Store requests still open in the maintenance queue.",
      href: "/admin/maintenance-requests",
      allowed: permitsTool(perms, attentionPermissions.requests),
      count: () => prisma.maintenanceRequest.count({ where: { status: "OPEN" } }),
    },
    {
      title: "Open parts tickets",
      detail: "Checkout tickets that have not been invoiced or voided.",
      href: "/admin/maintenance-tickets?status=OPEN",
      allowed: permitsTool(perms, attentionPermissions.tickets),
      count: () => prisma.partsCheckoutTicket.count({ where: { status: "OPEN" } }),
    },
  ].filter(({ allowed }) => allowed);

  const tallies = await Promise.allSettled(attention.map(({ count }) => Promise.resolve().then(count)));
  const workspaces = tools.filter(({ group }) => group === "Workspaces");

  return (
    <main className={styles.home}>
      <header className={styles.hero}>
        <div>
          <p className={styles.eyebrow}>SUCCESS PLUS · OFFICE</p>
          <h1>Admin Dashboard</h1>
          <p>See what needs attention, then open the right tool to take care of it.</p>
        </div>
        <Link href="#all-tools" className={styles.primary} prefetch={false}>Browse All Tools</Link>
      </header>

      <section className={styles.attention} aria-labelledby="admin-attention-title">
        <div className={styles.sectionHeading}>
          <h2 id="admin-attention-title">Needs Attention</h2>
          <p>Current queues you have permission to review.</p>
        </div>
        {attention.length ? (
          <ul className={styles.attentionList}>
            {attention.map(({ title, detail, href }, index) => {
              const tally = tallies[index];
              const count = tally.status === "fulfilled" ? tally.value : null;
              return (
                <li key={href}>
                  <Link href={href} className={styles.attentionLink} prefetch={false}>
                    <span className={styles.attentionCopy}><strong>{title}</strong><span>{detail}</span></span>
                    <span className={styles.attentionCount} data-state={count === null ? "unknown" : count ? "open" : "clear"} aria-label={count === null ? "Count unavailable" : `${count} waiting`}>
                      {count === null ? "Unavailable" : count.toLocaleString("en-US")}
                    </span>
                    <span className={styles.attentionArrow} aria-hidden="true">›</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : <p className={styles.empty}>No attention queues are assigned to your account. Your tools are listed below.</p>}
      </section>

      {!!workspaces.length && (
        <section aria-label="Workspaces" className={styles.workspaceRow}>
          {workspaces.map(({ title, href, description }) => (
            <Link key={href} href={href} className={styles.workspaceLink} prefetch={false} title={description}>{title} <span aria-hidden="true">›</span></Link>
          ))}
        </section>
      )}

      <AdminToolDirectory key={initialQuery} tools={tools} initialQuery={initialQuery} />
    </main>
  );
}
