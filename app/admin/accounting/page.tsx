import { getServerSession } from "next-auth";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";

import { canAccessAdmin } from "@/app/lib/admin-access";
import { authOptions } from "@/app/lib/auth";
import { loadUserPermissions } from "@/app/lib/permissions";
import { prisma } from "@/app/lib/prisma";
import { reportDateRange } from "@/app/lib/report-date-range";
import { accountingCapabilities } from "./access";
import WorkOrderSelection from "./work-order-selection";
import styles from "./accounting.module.css";

export const dynamic = "force-dynamic";

const ROW_LIMIT = 8;
const formatDate = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York",
});
const statuses: Record<string, string> = { DRAFT: "In progress", SUBMITTED: "Pending", FINALIZED: "Archived" };

type SearchParams = Record<string, string | string[] | undefined>;
type IconName = "coins" | "clipboard" | "invoice" | "store" | "cost" | "mileage" | "layers";
const icons: Record<IconName, string> = {
  coins: "M12 6c0 1.66-2.24 3-5 3S2 7.66 2 6s2.24-3 5-3 5 1.34 5 3ZM2 6v8c0 1.66 2.24 3 5 3m5-11v4m-10 0c0 1.66 2.24 3 5 3m15 0c0 1.66-2.24 3-5 3s-5-1.34-5-3 2.24-3 5-3 5 1.34 5 3Zm0 0v5c0 1.66-2.24 3-5 3s-5-1.34-5-3v-5",
  clipboard: "M9 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3m-6 0a3 3 0 0 1 6 0v2H9V4Zm0 9 2 2 4-4m-6 8h6",
  invoice: "M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Zm0 0v7h7M8 13h8m-8 4h8",
  store: "M20 10c0 5-8 12-8 12s-8-7-8-12a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  cost: "m14 7 3 3 4-4a6 6 0 0 1-8 8l-7 7a2 2 0 1 1-3-3l7-7a6 6 0 0 1 8-8Z",
  layers: "m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5",
  mileage: "M3 17a9 9 0 1 1 18 0v2H3Zm9-4 3-3m-3 3-2 2m-3-3h.01M12 8h.01m5 4h.01",
};

function Icon({ name }: { name: IconName }) {
  return (
    <svg className={styles.icon} aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
      <path d={icons[name]} />
    </svg>
  );
}

function inputValue(params: SearchParams, field: string, max: number) {
  const raw = params[field];
  return typeof raw === "string" ? raw.trim().slice(0, max) : "";
}

function href(path: string, query: Record<string, string>, hash = "") {
  const qs = new URLSearchParams(Object.entries(query).filter(([, value]) => value)).toString();
  return path + (qs ? `?${qs}` : "") + (hash ? `#${hash}` : "");
}

export default async function AccountingPage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  if (!(await canAccessAdmin(session))) redirect("/");
  const access = accountingCapabilities(await loadUserPermissions(session));
  if (!access.canOpen) redirect("/");

  const params = (await searchParams) ?? {};
  const from = inputValue(params, "from", 64);
  const to = inputValue(params, "to", 64);
  const requestedLocation = inputValue(params, "locationId", 100);
  const q = access.workOrders ? inputValue(params, "q", 100) : "";
  const vendor = inputValue(params, "vendor", 30) === "AMERICAN_PLUS" ? "AMERICAN_PLUS" : "SUCCESS_PLUS";
  const dateRange = reportDateRange(from, to);
  const locations = access.workOrders || access.reports
    ? await prisma.location.findMany({
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, name: true, active: true },
      })
    : [];
  const invalidLocation = Boolean(requestedLocation && !locations.some(({ id }) => id === requestedLocation));
  const locationId = invalidLocation ? "" : requestedLocation;

  const where: Prisma.WorkOrderWhereInput = {
    ...(locationId ? { locationId } : {}),
    ...(dateRange.from || dateRange.toExclusive ? {
      createdAt: { gte: dateRange.from ?? undefined, lt: dateRange.toExclusive ?? undefined },
    } : {}),
    ...(q ? {
      OR: [
        { id: { contains: q, mode: "insensitive" } },
        { workOrderNumber: { contains: q, mode: "insensitive" } },
        { notes: { contains: q, mode: "insensitive" } },
        { location: { name: { contains: q, mode: "insensitive" } } },
        { createdByUser: { name: { contains: q, mode: "insensitive" } } },
        { createdByUser: { email: { contains: q, mode: "insensitive" } } },
      ],
    } : {}),
  };
  const workOrders = access.workOrders && !dateRange.error && !invalidLocation
    ? await prisma.workOrder.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: ROW_LIMIT + 1,
        select: {
          id: true, status: true, workOrderNumber: true, createdAt: true,
          location: { select: { name: true } },
        },
      })
    : [];

  const dates = { from, to };
  const datesAndLocation = { ...dates, locationId };
  const invoiceQuery = { ...dates, vendor };
  const reports = [
    {
      authorized: access.reports,
      label: "Location Charges",
      details: "Look up billed items, invoice totals and taxes by store.",
      icon: "store" as const,
      href: href("/admin/reports/location-charges", datesAndLocation),
      valid: !dateRange.error && !invalidLocation,
    },
    {
      authorized: access.reports,
      label: "Work Order Costs",
      details: "Review parts, labor and mileage costs in the existing report.",
      icon: "cost" as const,
      href: href("/admin/reports/work-order-costs", dates),
      valid: !dateRange.error,
    },
    {
      authorized: access.workOrders,
      label: "Mileage & Labor",
      details: "Review trip mileage and hours by technician in the travel log.",
      icon: "mileage" as const,
      href: href("/admin/travel-log", datesAndLocation),
      valid: !dateRange.error && !invalidLocation,
    },
  ];

  return (
    <div className={styles.screen}>
      <header className={styles.hero}>
        <div><Icon name="coins" /><h1>Accounting</h1></div>
        <p>Find work orders, review invoice batches and open accounting reports.</p>
      </header>

      <form className={styles.filters} id="accounting-filters" method="get" action="/admin/accounting" aria-label="Accounting filters">
        <div className={styles.dates}>
          <label>From date<input type="date" name="from" defaultValue={from} /></label>
          <label>Through date<input type="date" name="to" defaultValue={to} /></label>
        </div>
        {access.workOrders || access.reports ? (
          <label className={styles.filterField}>Store<select name="locationId" defaultValue={locationId}>
            <option value="">All stores</option>
            {locations.map(({ id, name, active }) => <option value={id} key={id}>{name}{active ? "" : " (inactive)"}</option>)}
          </select></label>
        ) : null}
        {access.invoices ? (
          <label className={styles.filterField}>Invoice vendor format<select name="vendor" defaultValue={vendor}>
            <option value="SUCCESS_PLUS">Success Plus</option>
            <option value="AMERICAN_PLUS">American Plus</option>
          </select></label>
        ) : null}
        <div className={styles.filterActions}>
          <button type="submit" className={`${styles.button} ${styles.navyButton}`}>Apply Filters</button>
          <Link className={styles.textLink} href="/admin/accounting">Clear Filters</Link>
        </div>
      </form>
      {dateRange.error || invalidLocation ? (
        <p className={styles.warning} role="alert">
          {dateRange.error ? "Choose valid dates, with the through date on or after the from date. " : ""}
          {invalidLocation ? "Choose a store from the list." : ""}
        </p>
      ) : null}

      <div className={styles.panels}>
        {access.workOrders ? (
          <section className={styles.panel} aria-labelledby="accounting-work-orders">
            <h2 id="accounting-work-orders"><Icon name="clipboard" />Work Orders</h2>
            <div className={styles.search}>
              <label htmlFor="accounting-work-order-search">Find a work order</label>
              <div>
                <input id="accounting-work-order-search" type="search" name="q" form="accounting-filters"
                  defaultValue={q} maxLength={100} placeholder="Work order number, store, or technician" />
                <button type="submit" form="accounting-filters" className={`${styles.button} ${styles.navyButton}`}>Find</button>
              </div>
            </div>
            {!dateRange.error && !invalidLocation ? (
              <>
                <p className={styles.muted}>
                  {q ? `Results for “${q}”` : "Recent work orders"}{workOrders.length > ROW_LIMIT ? ` (first ${ROW_LIMIT})` : ""}
                </p>
                <div id="accounting-work-order-results">
                  <WorkOrderSelection key={JSON.stringify({ q, from, to, locationId })} rows={workOrders.slice(0, ROW_LIMIT).map((row) => ({
                    id: row.id,
                    label: row.workOrderNumber ?? "Work order (not numbered yet)",
                    store: row.location.name,
                    date: formatDate.format(row.createdAt),
                    status: statuses[row.status] ?? row.status,
                  }))} />
                </div>
                <div className={styles.workOrderFooter}>
                  <Link className={styles.textLink} href={href("/admin/work-orders", { q, ...dates })}>
                    Open Work Order List
                  </Link>
                  {locationId ? <p className={styles.muted}>The full list carries over dates and search, not the store filter.</p> : null}
                </div>
              </>
            ) : null}
          </section>
        ) : null}

        {access.invoices ? (
          <section className={styles.panel} aria-labelledby="accounting-invoices">
            <h2 id="accounting-invoices"><Icon name="invoice" />Invoices</h2>
            <div className={styles.queue}>
              <h3>Pending invoice generation</h3>
              <p>Review checked-out parts and pending manual invoices.</p>
              {dateRange.error ? null : (
                <Link className={`${styles.button} ${styles.queueLink}`} href={href("/admin/invoices", invoiceQuery, "invoice-pending")}>
                  <Icon name="layers" /> View Pending by Store and Vendor
                </Link>
              )}
            </div>
            {dateRange.error ? null : (
              <div className={styles.invoiceActions}>
                <Link className={`${styles.button} ${styles.primary}`} href={href("/admin/invoices", invoiceQuery, "invoice-generation")}>
                  Generate Invoices
                </Link>
                <Link className={`${styles.button} ${styles.outlineAccent}`} href={href("/admin/invoices", invoiceQuery, "invoice-last-batch")}>
                  Undo Last Generated
                </Link>
                <div className={styles.invoiceLinks}>
                  <Link className={styles.textLink} href={href("/admin/invoices", invoiceQuery, "invoice-last-batch")}>
                    Reprint Last Batch
                  </Link>
                  <Link className={styles.textLink} href={href("/admin/invoices", invoiceQuery, "invoice-history")}>
                    Recent Invoices, Print &amp; Export
                  </Link>
                </div>
              </div>
            )}
            <p className={styles.muted}>The store filter doesn’t apply to invoice batches. Undo and reprint require a generated batch.</p>
          </section>
        ) : null}
      </div>

      {reports.some((report) => report.authorized) ? (
        <section className={styles.reports} aria-label="Accounting reports">
          {reports.filter((report) => report.authorized).map((report) => (
            <div className={styles.report} key={report.label}>
              <Icon name={report.icon} />
              <div>
                <h2>{report.valid ? <Link href={report.href}>{report.label}</Link> : report.label}</h2>
                <p>{report.details}</p>
              </div>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}
