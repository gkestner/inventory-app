import Link from "next/link";
import { getServerSession } from "next-auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { InvoiceVendor, Permission } from "@prisma/client";
import { authOptions } from "@/app/lib/auth";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import { createInvoicesForWindow, reviewInvoicesForWindow } from "../actions";
import { invoiceReviewFilters, serializeInvoiceReview, type InvoiceReviewSearch } from "./filters";
import styles from "./review.module.css";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function invoiceEditor() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const perms = await loadUserPermissions(session);
  if (!perms.allowAll && !hasAnyPermission(perms, [Permission.ADMIN_EDIT_ITEMS])) redirect("/");
  const id = session.user?.id ?? null;
  const key = id || session.user?.email?.trim().toLowerCase();
  if (!key) redirect("/login");
  return { id, key };
}

const reviewPath = "/admin/invoices/review";
const batchCookie = "last_generated_invoice_batch";
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (cents: number) => currency.format(cents / 100);
const countLabel = (count: number, noun: string) => `${count.toLocaleString("en-US")} ${noun}${count === 1 ? "" : "s"}`;
const vendorLabel = (vendor: InvoiceVendor) => vendor === InvoiceVendor.AMERICAN_PLUS ? "American Plus" : "Success Plus";
const invoiceDateLabel = (date: Date) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(date);

export default async function InvoiceReviewPage({ searchParams }: { searchParams?: Promise<InvoiceReviewSearch> }) {
  const actor = await invoiceEditor();
  const search = (await searchParams) ?? {};
  const { raw, args, error } = invoiceReviewFilters(search);
  const notices: Record<string, string> = {
    changed: "The batch could not be generated from the previous review. Check the current totals and confirm again. No partial batch was saved.",
    account: "Your signed-in account changed. Review this batch again before generating.",
  };
  const status = typeof search.reviewStatus === "string" && Object.hasOwn(notices, search.reviewStatus)
    ? notices[search.reviewStatus]
    : "";
  const returnTo = serializeInvoiceReview(reviewPath, raw);
  const invoiceLink = serializeInvoiceReview("/admin/invoices", raw);
  const accountingLink = serializeInvoiceReview("/admin/accounting", raw);

  let snapshot: Awaited<ReturnType<typeof reviewInvoicesForWindow>> | null = null;
  let readError = "";
  if (args) {
    try { snapshot = await reviewInvoicesForWindow(args); }
    catch (reason) {
      const message = reason instanceof Error ? reason.message : "";
      readError = message.endsWith(": set a store number before generating the invoice batch.")
        || message.endsWith(": reconcile the checkout links on a pending draft before generating this batch.")
        ? message
        : "Could not calculate this invoice batch. No invoices were generated. Check vendor pricing and tax settings, then try again.";
    }
  }
  const groups = snapshot?.groups ?? [];
  const fingerprint = snapshot?.fingerprint ?? "";
  const selectedUser = actor.key;
  const printLimit = groups.length > 200;
  const canGenerate = groups.length > 0 && !printLimit && !!fingerprint;

  async function generateReviewedBatch() {
    "use server";
    const confirmedActor = await invoiceEditor();
    if (confirmedActor.key !== selectedUser) redirect(serializeInvoiceReview(reviewPath, raw, "account"));
    const parsed = invoiceReviewFilters(raw);
    if (!canGenerate || !parsed.args) redirect(returnTo);

    let ids: string[];
    try {
      const result = await createInvoicesForWindow({ ...parsed.args, reviewedFingerprint: fingerprint, createdByUserId: confirmedActor.id });
      ids = result.results.map((invoice) => invoice.invoiceId);
    } catch {
      redirect(serializeInvoiceReview(reviewPath, raw, "changed"));
    }

    const jar = await cookies();
    jar.set(batchCookie, JSON.stringify({ ids, createdAt: new Date().toISOString() }), {
      httpOnly: true, sameSite: "lax", path: "/",
    });
    revalidatePath("/admin/invoices");
    redirect(`/admin/invoices/print-batch?ids=${encodeURIComponent(ids.join(","))}&autoExport=1`);
  }

  const totals = groups.reduce((sum, group) => ({
    subtotal: sum.subtotal + group.subtotal, tax: sum.tax + group.tax, total: sum.total + group.total,
    checkoutCount: sum.checkoutCount + group.checkoutCount, draftCount: sum.draftCount + group.draftCount, generatedDraftCount: sum.generatedDraftCount + group.generatedDraftCount,
  }), { subtotal: 0, tax: 0, total: 0, checkoutCount: 0, draftCount: 0, generatedDraftCount: 0 });

  return (
    <main className={styles.review}>
      <header className={styles.panel}>
        <p className={styles.eyebrow}>Accounting · Invoices</p>
        <h1 className="sp-route-title">Review Invoice Batch</h1>
        <p>Check the pending entries, affected stores, and totals before generating. Opening this review does not create or issue invoices.</p>
        <nav aria-label="Invoice review navigation"><Link href={accountingLink}>Back to Accounting</Link><Link href={invoiceLink}>Invoice tools and history</Link></nav>
      </header>

      <section aria-labelledby="invoice-review-filters" className={styles.panel}>
        <h2 id="invoice-review-filters">Batch filters</h2>
        <form method="get" action={reviewPath} className={styles.filters}>
          <label>Vendor selection<select name="vendor" defaultValue={raw.vendor}><option value="SUCCESS_PLUS">Success Plus</option><option value="AMERICAN_PLUS">American Plus</option></select></label>
          <label>From date<input type="date" name="from" defaultValue={raw.from} /></label>
          <label>Through date<input type="date" name="to" defaultValue={raw.to} /></label>
          <label>New invoice date<input type="datetime-local" name="invoiceDate" defaultValue={raw.invoiceDate} required /></label>
          <button type="submit">Update Review</button>
        </form>
        <p className={styles.note}>
          {raw.vendor === InvoiceVendor.SUCCESS_PLUS
            ? "Success Plus selection includes both vendor queues. Each invoice still uses its actual vendor format."
            : "Only American Plus entries are included."}
          {" "}Invoice batches cover all eligible stores. Existing drafts, including batches generated but not yet issued, are matched by draft creation date and keep their stored invoice date and tax.
        </p>
        <p className={styles.note}>Selected window: <strong>{raw.from || "No start limit"}</strong> through <strong>{raw.to || "No end limit"}</strong>.</p>
        {status && <p className={styles.notice} role="status">{status}</p>}
        {(error || readError) && <p className={styles.notice} role="alert">{error || readError}</p>}
      </section>

      {snapshot && (
        <section className={styles.panel} aria-labelledby="invoice-review-total">
          <h2 id="invoice-review-total">Batch totals</h2>
          {!groups.length ? <p>No pending checkout tickets or invoice drafts match these filters.</p> : (
            <>
              <p>{countLabel(new Set(groups.map((group) => group.storeId)).size, "store")} · {countLabel(groups.length, "invoice group")} · {countLabel(totals.checkoutCount, "checkout ticket")} · {countLabel(totals.draftCount, "manual draft")}{totals.generatedDraftCount ? ` · ${countLabel(totals.generatedDraftCount, "previously generated draft")}` : ""}</p>
              <dl className={styles.totals}>
                <div><dt>Subtotal</dt><dd>{money(totals.subtotal)}</dd></div>
                <div><dt>Tax</dt><dd>{money(totals.tax)}</dd></div>
                <div><dt>Grand total</dt><dd>{money(totals.total)}</dd></div>
              </dl>
              <ul className={styles.groups} aria-label="Affected stores and vendor totals">
                {groups.map((group) => (
                  <li key={`${group.storeId}:${group.vendor}`}>
                    <h3>{group.storeNumber ? `#${group.storeNumber} ` : ""}{group.storeName}</h3>
                    <p><strong>{vendorLabel(group.vendor)}</strong> · {countLabel(group.checkoutCount, "checkout ticket")} · {countLabel(group.draftCount, "manual draft")}{group.generatedDraftCount ? ` · ${countLabel(group.generatedDraftCount, "previously generated draft")}` : ""}</p>
                    <p>{group.hasExistingDraft ? "Existing draft date" : "New invoice date"}: {invoiceDateLabel(group.invoiceDate)}</p>
                    <dl className={styles.totals}>
                      <div><dt>Subtotal</dt><dd>{money(group.subtotal)}</dd></div>
                      <div><dt>Tax</dt><dd>{money(group.tax)}</dd></div>
                      <div><dt>Total</dt><dd>{money(group.total)}</dd></div>
                    </dl>
                  </li>
                ))}
              </ul>
              {printLimit && <p className={styles.notice} role="alert">The batch print tool supports up to 200 invoices. Narrow the date window or vendor to continue.</p>}
              {canGenerate && (
                <form action={generateReviewedBatch} className={styles.confirm}>
                  <p>Generate and issue the reviewed batch, then open the print and export screen.</p>
                  <button type="submit">Generate Reviewed Batch</button>
                </form>
              )}
            </>
          )}
        </section>
      )}
    </main>
  );
}
