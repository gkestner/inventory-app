import { InvoiceVendor } from "@prisma/client";

export type InvoiceReviewSearch = Record<string, string | string[] | undefined>;

export function serializeInvoiceReview(path: string, input: { vendor: string; from: string; to: string; invoiceDate: string }, status = "") {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) if (value) query.set(key, value);
  if (status) query.set("reviewStatus", status);
  return `${path}?${query.toString()}`;
}

function strictDate(value: string, endOfDay: boolean) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error("Enter a valid date.");
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00"}`);
  if (date.getFullYear() !== Number(match[1]) || date.getMonth() + 1 !== Number(match[2]) || date.getDate() !== Number(match[3])) {
    throw new Error("Enter a valid calendar date.");
  }
  return date;
}

export function invoiceReviewFilters(input: InvoiceReviewSearch, now = new Date()) {
  const value = (key: string) => typeof input[key] === "string" ? input[key].trim().slice(0, 64) : "";
  const requestedVendor = value("vendor").toUpperCase();
  const vendor = requestedVendor === InvoiceVendor.AMERICAN_PLUS ? InvoiceVendor.AMERICAN_PLUS : InvoiceVendor.SUCCESS_PLUS;
  const from = value("from");
  const to = value("to");
  const invoiceDate = value("invoiceDate") || now.toISOString().slice(0, 16);
  const raw = { vendor, from, to, invoiceDate };
  try {
    if (requestedVendor && !Object.values(InvoiceVendor).includes(requestedVendor as InvoiceVendor)) throw new Error("Select a valid invoice vendor.");
    const periodStart = strictDate(from, false);
    const periodEnd = strictDate(to, true);
    if (periodStart && periodEnd && periodStart > periodEnd) throw new Error("From date must be on or before Through date.");
    const dateOnly = invoiceDate.slice(0, 10);
    const time = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?$/.test(invoiceDate);
    if (!time || !strictDate(dateOnly, false)) throw new Error("Enter a valid invoice date and time.");
    const chosen = new Date(invoiceDate);
    if (!Number.isFinite(chosen.getTime())) throw new Error("Enter a valid invoice date and time.");
    return { raw, args: { vendor, periodStart, periodEnd, invoiceDate: chosen }, error: "" };
  } catch (error) {
    return { raw, args: null, error: error instanceof Error ? error.message : "Invalid invoice filters." };
  }
}
