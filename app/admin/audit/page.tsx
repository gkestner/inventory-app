import styles from "../work-orders/office-records.module.css";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { Permission } from "@prisma/client";

import { authOptions } from "@/app/lib/auth";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import { getCompatDb } from "@/app/lib/workflow-foundations";

export const dynamic = "force-dynamic";

type SearchParams = { module?: string; q?: string };

type AuditRow = {
  id: string;
  createdAt: Date | string;
  module: string;
  action: string;
  entityType: string;
  entityId: string | null;
  message: string | null;
  actorUser: { name: string; email: string } | null;
};

type SessionShape = {
  user?: {
    email?: string | null;
  } | null;
} | null;

async function requireAuditView() {
  const session = (await getServerSession(authOptions)) as SessionShape;
  if (!session) redirect("/login");
  const perms = await loadUserPermissions(session);
  if (!perms.allowAll && !hasAnyPermission(perms, [Permission.ADMIN_VIEW_USERS, Permission.ADMIN_EDIT_USERS])) {
    redirect("/");
  }
}

export default async function AuditPage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  await requireAuditView();

  const sp = (await searchParams) ?? {};
  const moduleFilter = String(sp.module ?? "").trim();
  const q = String(sp.q ?? "").trim();

  const db = getCompatDb();
  const rows: AuditRow[] = db.auditLog?.findMany
    ? await db.auditLog.findMany({
        where: {
          ...(moduleFilter ? { module: moduleFilter } : {}),
          ...(q
            ? {
                OR: [
                  { action: { contains: q, mode: "insensitive" } },
                  { entityType: { contains: q, mode: "insensitive" } },
                  { entityId: { contains: q, mode: "insensitive" } },
                  { message: { contains: q, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        orderBy: { createdAt: "desc" },
        take: 600,
        include: {
          actorUser: { select: { name: true, email: true } },
        },
      }) as AuditRow[]
    : [];

  return (
    <main className={styles.screen} style={{ padding: 16 }}>
      <div style={{ maxWidth: 1300, margin: "0 auto", display: "grid", gap: 12 }}>
        <h1 className="sp-route-title" style={{ margin: 0, fontSize: 28, fontWeight: 900 }}>Audit Trail</h1>

        <form className={styles.auditFilter} method="get" style={{ border: "1px solid var(--border)", borderRadius: 12, padding: 12, background: "var(--surface)", display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input name="module" aria-label="Module" placeholder="module" defaultValue={moduleFilter} style={{ minWidth: 180 }} />
          <input name="q" aria-label="Search audit entries" placeholder="search" defaultValue={q} style={{ minWidth: 220 }} />
          <button type="submit" style={{ padding: "8px 12px", borderRadius: 10, border: "1px solid var(--border)", fontWeight: 800 }}>Apply</button>
        </form>

        {rows.length ? (
          <ul className={styles.records} aria-label="Audit entries">
            {rows.map((row) => (
              <li className={styles.record} key={row.id}>
                <div className={styles.recordHeader}>
                  <div>
                    <span className={styles.badge}>{row.module}</span>
                    <h2>{row.action}</h2>
                  </div>
                </div>
                <dl className={styles.facts}>
                  <div><dt>Time</dt><dd>{new Date(row.createdAt).toLocaleString()}</dd></div>
                  <div><dt>Actor</dt><dd>{row.actorUser ? `${row.actorUser.name} (${row.actorUser.email})` : "—"}</dd></div>
                  <div><dt>Entity</dt><dd>{row.entityType}{row.entityId ? `:${row.entityId}` : ""}</dd></div>
                </dl>
                {row.message ? <p className={styles.notes}>{row.message}</p> : null}
              </li>
            ))}
          </ul>
        ) : <p className={styles.empty}>No audit entries yet.</p>}
      </div>
    </main>
  );
}
