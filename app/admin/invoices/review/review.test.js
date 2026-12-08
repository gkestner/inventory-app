/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS fixture loads real TS services through tsx. */
require("tsx/cjs");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const Module = require("node:module");
const { isValidElement } = require("react");
const { InvoiceVendor: Vendor, Prisma } = require("@prisma/client");

const date = new Date("2026-10-15T15:00:00Z");
const filters = { vendor: Vendor.SUCCESS_PLUS, periodStart: new Date("2026-10-01T00:00:00Z"), periodEnd: new Date("2026-10-31T23:59:59Z"), invoiceDate: date };
const checkout = (id, vendor, overrides = {}) => ({
  id, storeId: "store-a", storeName: "Demo Store A", quantity: 2,
  taxableSnapshot: true, costSnapshot: 10, skuSnapshot: "DEMO", partNumberSnapshot: null,
  nameSnapshot: "Demo Part", vendorSnapshot: vendor, createdAt: date, item: { vendor: Vendor.SUCCESS_PLUS },
  ...overrides,
});
const line = (id, subtotal, tax) => ({
  id, sku: "MANUAL", partNumber: null, name: "Fixture Fee", quantity: 1,
  unitPrice: subtotal, taxable: true, submittedAt: date, lineSubtotal: subtotal, lineTax: tax, lineTotal: subtotal + tax,
});
const draft = (id, lines) => ({
  id, lines, storeId: "store-a", storeName: "Demo Store A", storeNumber: "101", vendor: Vendor.SUCCESS_PLUS,
  invoiceDate: new Date("2026-10-01T13:00:00Z"),
});
let tickets, drafts, calls, readCfgFailure, sessionActive, sessionId, updateCount;
function reset() {
  tickets = [checkout("ticket-sp", Vendor.SUCCESS_PLUS), checkout("ticket-ap", Vendor.AMERICAN_PLUS, { quantity: 1, taxableSnapshot: false })];
  drafts = [draft("draft-oldest", [line("manual-line-1", 7, 0.11)]), draft("draft-extra", [line("manual-line-2", 5, 0.09)])];
  calls = [];
  sessionActive = true;
  sessionId = "fixture-reviewer";
  readCfgFailure = false;
  updateCount = undefined;
}
const delegates = {
  invoice: {
    findMany: async (query) => {
      calls.push(["read-drafts", query]);
      return drafts.filter((invoice) => !query.where.vendor || invoice.vendor === query.where.vendor);
    },
    create: async ({ data }) => { calls.push(["new-invoice", data]); return { id: "new-invoice" }; },
    update: async ({ where, data }) => { calls.push(["update-draft", where, data]); },
    deleteMany: async (query) => { calls.push(["merge-extra-draft", query]); },
  },
  invoiceLine: {
    updateMany: async (query) => { calls.push(["move-lines", query]); },
    createMany: async (query) => { calls.push(["new-lines", query]); },
  },
  partsCheckoutTicket: {
    findMany: async (query) => { calls.push(["read-tickets", query]); return tickets; },
    updateMany: async (query) => { calls.push(["claim-tickets", query]); return { count: updateCount ?? query.where.id?.in.length ?? 0 }; },
  },
  invoiceVendorConfig: {
    findUnique: async ({ where }) => {
      if (readCfgFailure) throw Error("fixture pricing unavailable");
      return { vendor: where.vendor, taxRatePct: 10, partsUpchargePct: 20, partsPriceFormula: "cost * (1 + partsUpchargePct / 100)", taxFormula: "lineSubtotal * taxRatePct / 100" };
    },
  },
  location: { findMany: async () => [{ id: "store-a", name: "Demo Store A", locationNumber: "101" }] },
};
function load() {
  const original = Module._load;
  const mock = {
    "@/app/lib/prisma": { prisma: {
      $transaction: async (run, options) => { calls.push(["transaction", options]); return run(delegates); },
      invoice: { findMany: async () => [ { ...drafts[0], status: "DRAFT" } ] },
    } },
    "@/app/lib/auth": { authOptions: {} },
    "@/app/lib/permissions": { loadUserPermissions: async () => ({ allowAll: sessionActive }), hasAnyPermission: () => false },
    "next-auth": { getServerSession: async () => ({ user: { id: sessionId, email: "fixture@example.test" } }) },
    "next/navigation": { redirect: (path) => { throw Object.assign(Error("redirect"), { path }); } },
    "next/cache": { revalidatePath: () => {} },
    "next/headers": { cookies: async () => ({ set: (...args) => calls.push(["cookie", ...args]) }) },
    "./review.module.css": {},
  };
  Module._load = function (name, ...args) { return Object.hasOwn(mock, name) ? mock[name] : original.call(this, name, ...args); };
  try {
    return { ...require("../actions.ts"), ...require("./filters.ts"), page: require("./page.tsx").default, batchPrint: require("../print-batch/page.tsx").default };
  } finally { Module._load = original; }
}
const api = load();

function find(node, condition) {
  if (Array.isArray(node)) return node.map((child) => find(child, condition)).find(Boolean);
  if (!isValidElement(node)) return undefined;
  return condition(node) ? node : find(node.props.children, condition);
}

test("authoritative review matches planned generation for both vendors without taxing manual lines again", async () => {
  reset();
  const review = await api.reviewInvoicesForWindow(filters);
  const sp = review.groups.find((group) => group.vendor === Vendor.SUCCESS_PLUS);
  const ap = review.groups.find((group) => group.vendor === Vendor.AMERICAN_PLUS);
  assert.deepEqual([sp.subtotal, sp.tax, sp.total, sp.checkoutCount, sp.draftCount], [3600, 260, 3860, 1, 2]);
  assert.deepEqual([ap.subtotal, ap.tax, ap.total, ap.checkoutCount, ap.draftCount], [1200, 0, 1200, 1, 0]);
  assert.deepEqual([sp.partQuantity, sp.manualQuantity, ap.partQuantity, ap.manualQuantity], [2, 2, 1, 0]);
  assert.equal(sp.invoiceDate.toISOString(), drafts[0].invoiceDate.toISOString());
  assert.deepEqual(calls[0][1].isolationLevel, Prisma.TransactionIsolationLevel.RepeatableRead);
  assert(!calls.some(([name]) => name === "new-lines" || name === "claim-tickets"));
  const args = calls.find(([name]) => name === "read-tickets")[1];
  assert.deepEqual(args.where.createdAt, { gte: filters.periodStart, lte: filters.periodEnd });
  assert.equal(args.where.voidedAt, null);

  calls = [];
  const result = await api.createInvoicesForWindow({ ...filters, reviewedFingerprint: review.fingerprint, createdByUserId: "fixture-reviewer" });
  assert.equal(result.results.length, 2);
  assert(calls.some(([name, options]) => name === "transaction" && options.isolationLevel === Prisma.TransactionIsolationLevel.Serializable));
  const spWrite = calls.find(([name]) => name === "update-draft");
  assert.deepEqual(spWrite[1], { id: "draft-oldest" });
  assert.deepEqual([spWrite[2].subtotal, spWrite[2].taxTotal, spWrite[2].total, spWrite[2].status], [36, 2.6, 38.6, "ISSUED"]);
  const apWrite = calls.find(([name]) => name === "new-invoice")[1];
  assert.deepEqual([apWrite.vendor, apWrite.subtotal, apWrite.taxTotal, apWrite.total, apWrite.status], [Vendor.AMERICAN_PLUS, 12, 0, 12, "ISSUED"]);

  const onlyAp = await api.reviewInvoicesForWindow({ ...filters, vendor: Vendor.AMERICAN_PLUS });
  assert.deepEqual(onlyAp.groups.map((group) => group.vendor), [Vendor.AMERICAN_PLUS]);
});

test("changed checkout or manual line fails before invoice writes, even when totals still match", async () => {
  reset();
  const { fingerprint } = await api.reviewInvoicesForWindow(filters);
  drafts[0].lines[0].name = "Different label, same amount";
  calls = [];
  await assert.rejects(api.createInvoicesForWindow({ ...filters, reviewedFingerprint: fingerprint }), /changed after your review/);
  assert(!calls.some(([name]) => /new-lines|update-draft|new-invoice/.test(name)));
  readCfgFailure = true;
  await assert.rejects(api.reviewInvoicesForWindow(filters), /pricing unavailable/);
});

test("review guard validates filters, handles stale ticket claims, and binds confirmation to reviewer", async () => {
  reset();
  const invalid = api.invoiceReviewFilters({ from: "2026-02-30" }, date);
  assert.match(invalid.error, /calendar date/);
  assert.match(api.invoiceReviewFilters({ from: "2026-10-22", to: "2026-10-01" }, date).error, /before/);
  const { fingerprint } = await api.reviewInvoicesForWindow(filters);
  updateCount = 0;
  await assert.rejects(api.createInvoicesForWindow({ ...filters, reviewedFingerprint: fingerprint }), /changed after your review/);

  calls = [];
  sessionActive = false;
  await assert.rejects(api.page({}), { path: "/" });
  assert.deepEqual(calls, []);
  sessionActive = true;
  const body = await api.page({ searchParams: Promise.resolve({ vendor: "SUCCESS_PLUS", from: "2026-10-01", to: "2026-10-31", invoiceDate: "2026-10-15T15:00" }) });
  const action = find(body, (node) => node.type === "form" && typeof node.props.action === "function").props.action;
  sessionId = "different-user";
  await assert.rejects(action(), { path: /reviewStatus=account/ });
  assert(!calls.some(([name]) => name === "new-invoice"));
  sessionId = "fixture-reviewer";
  updateCount = undefined;
  await assert.rejects(action(), { path: /^\/admin\/invoices\/print-batch\?ids=.*autoExport=1$/ });
  assert(calls.some(([name, key]) => name === "cookie" && key === "last_generated_invoice_batch"));
});

test("legacy batch-print GET does not issue drafts or bypass the review", async () => {
  reset();
  await assert.rejects(api.batchPrint({ searchParams: Promise.resolve({}) }), { path: "/admin/invoices/review" });
  await assert.rejects(api.batchPrint({ searchParams: Promise.resolve({ ids: "draft-oldest" }) }), { path: "/admin/invoices/review" });
  assert.deepEqual(calls, []);
});

test("existing generated drafts are offered in review with stored tax and safely move their checkout links", async () => {
  reset();
  drafts.push(draft("legacy-draft", [{
    ...line("existing-checkout-line", 3, 0.14), checkoutId: "old-invoiced-checkout",
    checkout: { id: "old-invoiced-checkout", invoiceId: "legacy-draft", status: "INVOICED" },
  }]));
  const snapshot = await api.reviewInvoicesForWindow(filters);
  const sp = snapshot.groups.find((group) => group.vendor === Vendor.SUCCESS_PLUS);
  assert.deepEqual([sp.subtotal, sp.tax, sp.total, sp.draftCount, sp.generatedDraftCount], [3900, 274, 4174, 2, 1]);
  assert.deepEqual([sp.partQuantity, sp.manualQuantity], [3, 2]);
  await api.createInvoicesForWindow({ ...filters, reviewedFingerprint: snapshot.fingerprint });
  assert(calls.some(([name, query]) => name === "claim-tickets" && query.where.invoiceId?.in.includes("legacy-draft") && query.data.invoiceId === "draft-oldest"));
  drafts[2].lines[0].checkout.invoiceId = "inconsistent";
  await assert.rejects(api.reviewInvoicesForWindow(filters), /reconcile the checkout links/);
});

test("duplicate confirmation cannot generate a second batch after the first was issued", async () => {
  reset();
  const { fingerprint } = await api.reviewInvoicesForWindow(filters);
  await api.createInvoicesForWindow({ ...filters, reviewedFingerprint: fingerprint });
  // Model the committed result: no reviewed open tickets or draft invoices remain.
  tickets = [];
  drafts = [];
  calls = [];
  await assert.rejects(api.createInvoicesForWindow({ ...filters, reviewedFingerprint: fingerprint }), /changed after your review/);
  assert(!calls.some(([name]) => /new-lines|update-draft|new-invoice/.test(name)));
});
