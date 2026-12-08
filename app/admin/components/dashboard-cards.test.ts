import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedDashboardCards, normalizeDashboardCards, summarizePendingInvoices, type MetricId } from "./dashboard-cards";

test("validates card content and preserves explicit empty layout and ordering", () => {
  assert.deepEqual(normalizeDashboardCards([]), []);
  const cards = [
    { type: "note", title: "Follow up", text: "Check part deliveries" },
    { type: "shortcut", href: "/admin/invoices" },
    { type: "metric", id: "pending-invoices" },
  ];
  assert.deepEqual(normalizeDashboardCards(cards), cards);
  for (const href of ["//example.com", "/\\example.com", "https://example.com", "javascript:alert(1)", "/bad space"]) {
    assert.equal(normalizeDashboardCards([{ type: "shortcut", href }]), null);
  }
  assert.equal(normalizeDashboardCards([cards[2], cards[2]]), null);
  assert.equal(normalizeDashboardCards([{ type: "metric", id: "hidden-data" }]), null);
  assert.equal(normalizeDashboardCards([{ type: "note", title: "   ", text: "Test" }]), null);
  assert.equal(normalizeDashboardCards(Array.from({ length: 13 }, (_, i) => ({ type: "note", title: String(i), text: "Test" }))), null);
  assert.deepEqual(allowedDashboardCards(normalizeDashboardCards(cards)!, new Set<MetricId>(), new Set()), [cards[0]]);
});

test("counts invoice groups and sums quantities and cents across both vendors accurately", () => {
  assert.deepEqual(summarizePendingInvoices([
    { partQuantity: 4, manualQuantity: 0, subtotal: 10001, tax: 500, total: 10501 },
    { partQuantity: 6, manualQuantity: 2, subtotal: 2019, tax: 101, total: 2120 },
  ]), { invoiceCount: 2, partQuantity: 10, manualQuantity: 2, subtotal: 12020, tax: 601, total: 12621 });
  assert.equal(summarizePendingInvoices([]).invoiceCount, 0);
});
