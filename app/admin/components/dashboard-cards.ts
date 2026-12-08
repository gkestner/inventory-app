export const metricCards = [
  { id: "pending-invoices", title: "Pending Invoices" },
  { id: "maintenance-requests", title: "Open maintenance requests" },
  { id: "work-order-review", title: "Work orders to review" },
  { id: "parts-to-order", title: "Parts to Order" },
  { id: "parts-receiving", title: "Arrived parts to receive" },
  { id: "inventory-alerts", title: "Open inventory alerts" },
  { id: "parts-tickets", title: "Open parts tickets" },
] as const;

export type MetricId = typeof metricCards[number]["id"];
const ids = new Set<string>(metricCards.map(({ id }) => id));
export const dashboardPreferenceKey = "adminDashboardCards";
export const maxDashboardCards = 12;

export type DashboardCard =
  | { type: "metric"; id: MetricId }
  | { type: "shortcut"; href: string }
  | { type: "note"; title: string; text: string };

export function normalizeDashboardCards(value: unknown): DashboardCard[] | null {
  if (!Array.isArray(value) || value.length > maxDashboardCards) return null;
  const result: DashboardCard[] = [];
  const unique = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    let card: DashboardCard;
    if (raw.type === "metric" && typeof raw.id === "string" && ids.has(raw.id)) {
      card = { type: "metric", id: raw.id as MetricId };
    } else if (raw.type === "shortcut" && typeof raw.href === "string" && raw.href.length <= 250
      && /^\/(?!\/)[^\\\s]*$/.test(raw.href)) {
      card = { type: "shortcut", href: raw.href };
    } else if (raw.type === "note" && typeof raw.title === "string" && typeof raw.text === "string"
      && raw.title.trim() && raw.title.length <= 60 && raw.text.trim() && raw.text.length <= 400) {
      card = { type: "note", title: raw.title.trim(), text: raw.text.trim() };
    } else {
      return null;
    }
    const key = JSON.stringify(card);
    if (unique.has(key)) return null;
    unique.add(key);
    result.push(card);
  }
  return result;
}

export function allowedDashboardCards(cards: DashboardCard[], allowedMetrics: ReadonlySet<MetricId>, allowedLinks: ReadonlySet<string>) {
  return cards.filter((card) => card.type === "note" || (card.type === "metric" ? allowedMetrics.has(card.id) : allowedLinks.has(card.href)));
}

type InvoiceDashboardGroup = {
  subtotal: number;
  tax: number;
  total: number;
  partQuantity: number;
  manualQuantity: number;
};

export function summarizePendingInvoices(groups: InvoiceDashboardGroup[]) {
  return groups.reduce<InvoiceDashboardGroup & { invoiceCount: number }>((sum, group) => ({
    invoiceCount: sum.invoiceCount + 1,
    partQuantity: sum.partQuantity + group.partQuantity,
    manualQuantity: sum.manualQuantity + group.manualQuantity,
    subtotal: sum.subtotal + group.subtotal,
    tax: sum.tax + group.tax,
    total: sum.total + group.total,
  }), { invoiceCount: 0, partQuantity: 0, manualQuantity: 0, subtotal: 0, tax: 0, total: 0 });
}
