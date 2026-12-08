// app/admin/invoices/actions.ts
import { prisma } from "@/app/lib/prisma";
import { InvoiceStatus, InvoiceVendor, PartsCheckoutStatus, Prisma } from "@prisma/client";
import { createHash } from "node:crypto";

/**
 * Safe expression evaluator:
 * - supports numbers, + - * /, parentheses
 * - supports variables (whitelisted per evaluator)
 * - supports helpers: min,max,round,floor,ceil,abs
 * - NO property access, NO strings, NO arbitrary identifiers
 * - hard limits on formula size/complexity
 */

type Op = "+" | "-" | "*" | "/";

type Tok =
  | { t: "num"; v: number }
  | { t: "id"; v: string }
  | { t: "op"; v: Op }
  | { t: "lp" }
  | { t: "rp" }
  | { t: "comma" };

const MAX_FORMULA_CHARS = 400;
const MAX_TOKENS = 200;

function isDigit(ch: string) {
  return ch >= "0" && ch <= "9";
}
function isAlpha(ch: string) {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_";
}
function isAlphaNum(ch: string) {
  return isAlpha(ch) || isDigit(ch);
}

function tokenize(input: string): Tok[] {
  const s = String(input ?? "").trim();
  if (!s) throw new Error("Formula is empty.");
  if (s.length > MAX_FORMULA_CHARS) {
    throw new Error(`Formula is too long (max ${MAX_FORMULA_CHARS} characters).`);
  }

  const out: Tok[] = [];
  let i = 0;

  const pushTok = (t: Tok) => {
    out.push(t);
    if (out.length > MAX_TOKENS) {
      throw new Error(`Formula is too complex (max ${MAX_TOKENS} tokens).`);
    }
  };

  while (i < s.length) {
    const c = s[i];

    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      i++;
      continue;
    }

    if (c === "(") {
      pushTok({ t: "lp" });
      i++;
      continue;
    }
    if (c === ")") {
      pushTok({ t: "rp" });
      i++;
      continue;
    }
    if (c === ",") {
      pushTok({ t: "comma" });
      i++;
      continue;
    }

    if (c === "+" || c === "-" || c === "*" || c === "/") {
      pushTok({ t: "op", v: c });
      i++;
      continue;
    }

    if (isDigit(c) || c === ".") {
      let j = i;
      let seenDot = false;

      if (s[j] === ".") {
        seenDot = true;
        j++;
        if (j >= s.length || !isDigit(s[j])) {
          throw new Error(`Invalid number near "." at position ${i + 1}.`);
        }
      }

      while (j < s.length) {
        const ch = s[j];
        if (isDigit(ch)) {
          j++;
          continue;
        }
        if (ch === ".") {
          if (seenDot) break;
          seenDot = true;
          j++;
          continue;
        }
        break;
      }

      const raw = s.slice(i, j);
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error(`Invalid number: ${raw}`);
      pushTok({ t: "num", v: n });
      i = j;
      continue;
    }

    if (isAlpha(c)) {
      let j = i;
      while (j < s.length && isAlphaNum(s[j])) j++;
      const raw = s.slice(i, j);
      if (raw.length > 40) throw new Error("Identifier is too long.");
      pushTok({ t: "id", v: raw });
      i = j;
      continue;
    }

    throw new Error(`Invalid character "${c}".`);
  }

  return out;
}

function normalizeUnary(tokens: Tok[]): Tok[] {
  const out: Tok[] = [];
  for (const tok of tokens) {
    if (tok.t === "op" && tok.v === "-") {
      const prev = out[out.length - 1];
      const isUnary = !prev || prev.t === "op" || prev.t === "lp" || prev.t === "comma";
      if (isUnary) {
        out.push({ t: "num", v: 0 });
        out.push({ t: "op", v: "-" });
        continue;
      }
    }
    out.push(tok);
  }
  return out;
}

function prec(op: Op) {
  return op === "*" || op === "/" ? 2 : 1;
}

type Rpn =
  | { t: "num"; v: number }
  | { t: "var"; v: string }
  | { t: "op"; v: Op }
  | { t: "fn"; v: string; argc: number };

const HELPERS = new Set(["min", "max", "round", "floor", "ceil", "abs"]);

function toRpn(tokens: Tok[], allowedVars: Set<string>): Rpn[] {
  const out: Rpn[] = [];
  const stack: Array<
    | { k: "op"; v: Op }
    | { k: "lp" }
    | { k: "fn"; name: string; argc: number; seenArg: boolean }
  > = [];

  const peekTok = (idx: number) => (idx >= 0 && idx < tokens.length ? tokens[idx] : null);

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    if (tok.t === "num") {
      out.push({ t: "num", v: tok.v });
      const top = stack[stack.length - 1];
      if (top?.k === "fn") top.seenArg = true;
      continue;
    }

    if (tok.t === "id") {
      const next = peekTok(i + 1);
      const name = tok.v;

      if (next?.t === "lp") {
        const lname = name.toLowerCase();
        if (!HELPERS.has(lname)) {
          throw new Error(`Unknown function "${name}". Allowed: ${Array.from(HELPERS).join(", ")}`);
        }
        stack.push({ k: "fn", name: lname, argc: 0, seenArg: false });
        continue;
      }

      const vname = name;
      if (!allowedVars.has(vname)) {
        throw new Error(`Unknown identifier "${vname}".`);
      }
      out.push({ t: "var", v: vname });
      const top = stack[stack.length - 1];
      if (top?.k === "fn") top.seenArg = true;
      continue;
    }

    if (tok.t === "lp") {
      stack.push({ k: "lp" });
      continue;
    }

    if (tok.t === "comma") {
      while (stack.length) {
        const top = stack[stack.length - 1];
        if (top.k === "lp") break;
        if (top.k === "op") {
          out.push({ t: "op", v: top.v });
          stack.pop();
          continue;
        }
        break;
      }
      for (let j = stack.length - 1; j >= 0; j--) {
        const x = stack[j];
        if (x.k === "fn") {
          x.argc += 1;
          x.seenArg = false;
          break;
        }
      }
      continue;
    }

    if (tok.t === "op") {
      while (stack.length) {
        const top = stack[stack.length - 1];
        if (top.k === "op" && prec(top.v) >= prec(tok.v)) {
          out.push({ t: "op", v: top.v });
          stack.pop();
          continue;
        }
        break;
      }
      stack.push({ k: "op", v: tok.v });
      continue;
    }

    if (tok.t === "rp") {
      let matched = false;
      while (stack.length) {
        const top = stack.pop()!;
        if (top.k === "lp") {
          matched = true;
          break;
        }
        if (top.k === "op") out.push({ t: "op", v: top.v });
      }
      if (!matched) throw new Error("Mismatched parentheses.");

      const fnTop = stack[stack.length - 1];
      if (fnTop?.k === "fn") {
        const argc = fnTop.argc + (fnTop.seenArg ? 1 : 0);
        if (argc <= 0) throw new Error(`Function "${fnTop.name}" requires arguments.`);
        out.push({ t: "fn", v: fnTop.name, argc });
        stack.pop();
        const parent = stack[stack.length - 1];
        if (parent?.k === "fn") parent.seenArg = true;
      }

      continue;
    }
  }

  while (stack.length) {
    const top = stack.pop()!;
    if (top.k === "lp") throw new Error("Mismatched parentheses.");
    if (top.k === "op") out.push({ t: "op", v: top.v });
    else throw new Error("Invalid formula.");
  }

  return out;
}

function evalRpn(rpn: Rpn[], vars: Record<string, number>): number {
  const st: number[] = [];

  const popN = () => {
    const v = st.pop();
    if (v === undefined) throw new Error("Invalid formula.");
    return v;
  };

  for (const tok of rpn) {
    if (tok.t === "num") {
      st.push(tok.v);
      continue;
    }
    if (tok.t === "var") {
      const v = vars[tok.v];
      if (!Number.isFinite(v)) throw new Error(`Variable "${tok.v}" is not a valid number.`);
      st.push(v);
      continue;
    }
    if (tok.t === "op") {
      const b = popN();
      const a = popN();
      let r = 0;
      if (tok.v === "+") r = a + b;
      else if (tok.v === "-") r = a - b;
      else if (tok.v === "*") r = a * b;
      else {
        if (b === 0) throw new Error("Division by zero.");
        r = a / b;
      }
      if (!Number.isFinite(r)) throw new Error("Formula result is not finite.");
      st.push(r);
      continue;
    }
    if (tok.t === "fn") {
      const argc = tok.argc;

      const args: number[] = [];
      for (let i = 0; i < argc; i++) args.push(popN());
      args.reverse();

      const name = tok.v;
      let r = 0;

      if (name === "min") r = Math.min(...args);
      else if (name === "max") r = Math.max(...args);
      else if (name === "abs") {
        if (args.length !== 1) throw new Error("abs(x) expects 1 argument.");
        r = Math.abs(args[0]);
      } else if (name === "round") {
        if (args.length === 1) r = Math.round(args[0]);
        else if (args.length === 2) {
          const [x, dRaw] = args;
          if (!Number.isFinite(dRaw)) throw new Error("round(x, decimals): decimals must be a valid number.");
          const d = Math.trunc(dRaw);
          if (d !== dRaw) throw new Error("round(x, decimals): decimals must be an integer.");
          if (d < 0 || d > 6) throw new Error("round(x, decimals): decimals must be between 0 and 6.");
          const p = Math.pow(10, d);
          r = Math.round(x * p) / p;
        } else throw new Error("round(x) or round(x, decimals).");
      } else if (name === "floor") {
        if (args.length !== 1) throw new Error("floor(x) expects 1 argument.");
        r = Math.floor(args[0]);
      } else if (name === "ceil") {
        if (args.length !== 1) throw new Error("ceil(x) expects 1 argument.");
        r = Math.ceil(args[0]);
      } else {
        throw new Error(`Unknown function "${name}".`);
      }

      if (!Number.isFinite(r)) throw new Error("Formula result is not finite.");
      st.push(r);
      continue;
    }
    throw new Error("Invalid token.");
  }

  if (st.length !== 1) throw new Error("Invalid formula.");
  return st[0];
}

function evaluateExpression(formula: string, allowedVars: Set<string>, vars: Record<string, number>) {
  const tokens = normalizeUnary(tokenize(formula));
  const rpn = toRpn(tokens, allowedVars);
  const result = evalRpn(rpn, vars);
  return Number(result.toFixed(6));
}

// -----------------------------
// Public helpers used by invoice creation
// -----------------------------

export async function evaluatePartsPriceFormula(
  formula: string,
  input: { cost: number; partsUpchargePct: number }
): Promise<number> {
  const { cost, partsUpchargePct } = input;
  if (!Number.isFinite(cost) || cost < 0) throw new Error("Cost must be a valid non-negative number.");
  if (!Number.isFinite(partsUpchargePct) || partsUpchargePct < 0) throw new Error("partsUpchargePct must be non-negative.");

  return evaluateExpression(formula, new Set(["cost", "partsUpchargePct"]), { cost, partsUpchargePct });
}

export async function evaluateTaxFormula(
  formula: string,
  input: { lineSubtotal: number; taxRatePct: number; quantity: number; unitPrice: number }
): Promise<number> {
  const { lineSubtotal, taxRatePct, quantity, unitPrice } = input;

  for (const [k, v] of Object.entries({ lineSubtotal, taxRatePct, quantity, unitPrice })) {
    if (!Number.isFinite(v)) throw new Error(`${k} must be a valid number.`);
  }
  if (quantity < 0) throw new Error("quantity must be non-negative.");
  if (taxRatePct < 0 || taxRatePct > 200) throw new Error("taxRatePct must be between 0 and 999.99.");

  return evaluateExpression(
    formula,
    new Set(["lineSubtotal", "taxRatePct", "quantity", "unitPrice"]),
    { lineSubtotal, taxRatePct, quantity, unitPrice }
  );
}

// -----------------------------
// Vendor config loader (safe for older schema)
// -----------------------------

const DEFAULTS = {
  taxRatePct: 0,
  taxFormula: "lineSubtotal * (taxRatePct / 100)",
  partsUpchargePct: 0,
  partsPriceFormula: "cost * (1 + (partsUpchargePct / 100))",
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function toNumberLoose(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

type InvoiceVendorConfigRowFull = {
  vendor?: unknown;
  taxRatePct?: unknown;
  taxFormula?: unknown;
  partsUpchargePct?: unknown;
  partsPriceFormula?: unknown;
};

type InvoiceVendorConfigRowPartial = {
  vendor?: unknown;
  taxRatePct?: unknown;
  partsUpchargePct?: unknown;
};

function getInvoiceVendorConfigClient(db: Pick<Prisma.TransactionClient, "invoiceVendorConfig">) {
  // Avoid prisma-as-any. Keep unknown + safe runtime checks.
  const p = db as unknown as { invoiceVendorConfig?: unknown };
  const model = p.invoiceVendorConfig;
  if (!model || !isRecord(model)) return null;

  const findUnique = model.findUnique;
  if (typeof findUnique !== "function") return null;

  return {
    findUnique: findUnique as (args: unknown) => Promise<unknown>,
  };
}

export async function loadVendorPricingAndTaxConfig(
  vendor: InvoiceVendor,
  db: Pick<Prisma.TransactionClient, "invoiceVendorConfig"> = prisma,
  strict = false,
): Promise<{
  vendor: InvoiceVendor;
  taxRatePct: number;
  taxFormula: string;
  partsUpchargePct: number;
  partsPriceFormula: string;
}> {
  const client = getInvoiceVendorConfigClient(db);
  if (!client) return { vendor, ...DEFAULTS };

  // Try full schema first
  try {
    const rowU = await client.findUnique({
      where: { vendor },
      select: {
        vendor: true,
        taxRatePct: true,
        taxFormula: true,
        partsUpchargePct: true,
        partsPriceFormula: true,
      },
    });

    if (!rowU || !isRecord(rowU)) return { vendor, ...DEFAULTS };
    const row = rowU as InvoiceVendorConfigRowFull;

    return {
      vendor,
      taxRatePct: toNumberLoose(row.taxRatePct ?? DEFAULTS.taxRatePct),
      taxFormula: String((row.taxFormula as string | undefined) || DEFAULTS.taxFormula),
      partsUpchargePct: toNumberLoose(row.partsUpchargePct ?? DEFAULTS.partsUpchargePct),
      partsPriceFormula: String((row.partsPriceFormula as string | undefined) || DEFAULTS.partsPriceFormula),
    };
  } catch (error) {
    if (strict) throw error;
    // Fall back to older schema (no formula fields)
    try {
      const rowU = await client.findUnique({
        where: { vendor },
        select: {
          vendor: true,
          taxRatePct: true,
          partsUpchargePct: true,
        },
      });

      if (!rowU || !isRecord(rowU)) return { vendor, ...DEFAULTS };
      const row = rowU as InvoiceVendorConfigRowPartial;

      return {
        vendor,
        taxRatePct: toNumberLoose(row.taxRatePct ?? DEFAULTS.taxRatePct),
        taxFormula: DEFAULTS.taxFormula,
        partsUpchargePct: toNumberLoose(row.partsUpchargePct ?? DEFAULTS.partsUpchargePct),
        partsPriceFormula: DEFAULTS.partsPriceFormula,
      };
    } catch {
      return { vendor, ...DEFAULTS };
    }
  }
}

// -----------------------------
// Invoice generation
// -----------------------------

function round2(n: number) {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function toCents(n: number) {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}
function fromCents(c: number) {
  return (c || 0) / 100;
}

function normalizeVendor(v: unknown): InvoiceVendor {
  return String(v ?? "").toUpperCase() === "AMERICAN_PLUS" ? InvoiceVendor.AMERICAN_PLUS : InvoiceVendor.SUCCESS_PLUS;
}

function effectiveTicketVendor(ticket: { vendorSnapshot?: unknown; item?: { vendor?: unknown } | null }): InvoiceVendor {
  return normalizeVendor(ticket.vendorSnapshot ?? ticket.item?.vendor);
}

type BatchFilters = {
  vendor: InvoiceVendor;
  periodStart?: Date | null;
  periodEnd?: Date | null;
  invoiceDate: Date;
};

const checkoutSelect = {
  id: true, storeId: true, storeName: true, quantity: true, taxableSnapshot: true,
  costSnapshot: true, skuSnapshot: true, partNumberSnapshot: true, nameSnapshot: true, vendorSnapshot: true,
  createdAt: true, item: { select: { vendor: true } },
} satisfies Prisma.PartsCheckoutTicketSelect;

type Checkout = Prisma.PartsCheckoutTicketGetPayload<{ select: typeof checkoutSelect }>;
type VendorConfig = Awaited<ReturnType<typeof loadVendorPricingAndTaxConfig>>;

async function buildCheckoutLine(ticket: Checkout, config: VendorConfig) {
  const cost = Math.max(0, toNumberLoose(ticket.costSnapshot));
  const quantity = Math.max(0, toNumberLoose(ticket.quantity));
  const unitPrice = round2(await evaluatePartsPriceFormula(config.partsPriceFormula, {
    cost, partsUpchargePct: config.partsUpchargePct,
  }));
  const lineSubtotal = round2(unitPrice * quantity);
  const taxable = Boolean(ticket.taxableSnapshot);
  const lineTax = taxable ? round2(await evaluateTaxFormula(config.taxFormula, {
    lineSubtotal, taxRatePct: config.taxRatePct, quantity, unitPrice,
  })) : 0;
  return {
    checkoutId: ticket.id, submittedAt: ticket.createdAt, sku: ticket.skuSnapshot,
    partNumber: ticket.partNumberSnapshot ?? null, name: ticket.nameSnapshot,
    quantity, unitPrice, taxable, lineSubtotal, lineTax, lineTotal: round2(lineSubtotal + lineTax),
  };
}

function reviewChanged() {
  return new Error("The invoice batch changed after your review. Check the updated details before generating.");
}

function validatedBatchFilters(args: BatchFilters) {
  const vendor = normalizeVendor(args.vendor);
  const from = args.periodStart ? new Date(args.periodStart) : null;
  const to = args.periodEnd ? new Date(args.periodEnd) : null;
  const invoiceDate = new Date(args.invoiceDate);
  if ([from, to, invoiceDate].some((date) => date && !Number.isFinite(date.getTime()))) {
    throw new Error("Invalid invoice dates.");
  }
  if (from && to && from > to) throw new Error("From date must be on or before Through date.");
  return { vendor, from, to, invoiceDate };
}

/** One source of truth for both the read-only review and the write transaction.
 * Success Plus mode historically batches both vendors; American Plus limits to its own entries. */
async function planInvoiceBatch(args: BatchFilters, db: Prisma.TransactionClient) {
  const { vendor, from, to, invoiceDate } = validatedBatchFilters(args);
  const dates = from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {};
  const [existingDrafts, allCheckouts] = await Promise.all([
    db.invoice.findMany({
      where: {
        status: InvoiceStatus.DRAFT, ...(vendor === InvoiceVendor.AMERICAN_PLUS ? { vendor } : {}), ...dates,
        lines: { some: {} },
      },
      orderBy: [{ createdAt: "asc" }, { storeName: "asc" }, { id: "asc" }],
      take: 5000,
      select: {
        id: true, storeId: true, storeName: true, storeNumber: true, vendor: true, invoiceDate: true,
        lines: {
          select: {
            id: true, checkoutId: true, sku: true, partNumber: true, name: true, quantity: true, unitPrice: true,
            checkout: { select: { id: true, invoiceId: true, status: true } },
            taxable: true, submittedAt: true, lineSubtotal: true, lineTax: true, lineTotal: true,
          },
          orderBy: { id: "asc" },
        },
      },
    }),
    db.partsCheckoutTicket.findMany({
      where: { status: PartsCheckoutStatus.OPEN, invoicedAt: null, voidedAt: null, ...dates },
      select: checkoutSelect,
      orderBy: [{ storeName: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take: 20000,
    }),
  ]);
  // Keep historical cap-before-routing behavior for American Plus.
  const tickets = vendor === InvoiceVendor.AMERICAN_PLUS
    ? allCheckouts.filter((ticket) => effectiveTicketVendor(ticket) === vendor)
    : allCheckouts;
  type ExistingDraft = typeof existingDrafts[number];
  type GroupSource = { storeId: string; vendor: InvoiceVendor; drafts: ExistingDraft[]; tickets: Checkout[] };
  const groups = new Map<string, GroupSource>();
  function group(storeId: string, entryVendor: InvoiceVendor): GroupSource {
    const key = `${storeId}::${entryVendor}`;
    let value = groups.get(key);
    if (!value) {
      value = { storeId, vendor: entryVendor, drafts: [], tickets: [] };
      groups.set(key, value);
    }
    return value;
  }
  for (const draft of existingDrafts) {
    if (draft.lines.some((line) => line.checkoutId && (line.checkout?.invoiceId !== draft.id || line.checkout?.status !== PartsCheckoutStatus.INVOICED))) {
      throw new Error(`${draft.storeName}: reconcile the checkout links on a pending draft before generating this batch.`);
    }
    group(draft.storeId, draft.vendor).drafts.push(draft);
  }
  for (const ticket of tickets) group(ticket.storeId, effectiveTicketVendor(ticket)).tickets.push(ticket);

  const configs = new Map(await Promise.all(
    [...new Set(tickets.map(effectiveTicketVendor))].map(async (entryVendor) =>
      [entryVendor, await loadVendorPricingAndTaxConfig(entryVendor, db, true)] as const),
  ));
  const locations = tickets.length ? await db.location.findMany({
    where: { id: { in: [...new Set(tickets.map((ticket) => ticket.storeId))] } },
    select: { id: true, name: true, locationNumber: true },
  }) : [];
  const locationById = new Map(locations.map((location) => [location.id, location]));

  const planned = await Promise.all([...groups.values()].map(async (source) => {
    const { storeId, vendor: entryVendor, drafts, tickets: groupTickets } = source;
    const location = locationById.get(storeId);
    const draft = drafts[0];
    const storeName = draft?.storeName ?? location?.name ?? groupTickets[0]?.storeName ?? storeId;
    const storeNumber = draft?.storeNumber ?? String(location?.locationNumber ?? "").trim();
    if (groupTickets.length && (!location || !String(location.locationNumber ?? "").trim())) {
      throw new Error(`${storeName}: set a store number before generating the invoice batch.`);
    }
    const checkoutLines = groupTickets.length
      ? await Promise.all(groupTickets.map((ticket) => buildCheckoutLine(ticket, configs.get(entryVendor)!)))
      : [];
    const storedLines = drafts.flatMap((invoice) => invoice.lines);
    const lines = [...checkoutLines, ...storedLines];
    const subtotal = lines.reduce((sum, line) => sum + toCents(Number(line.lineSubtotal)), 0);
    const tax = lines.reduce((sum, line) => sum + toCents(Number(line.lineTax)), 0);
    const total = lines.reduce((sum, line) => sum + toCents(Number(line.lineTotal)), 0);
    const submitted = checkoutLines.map((line) => line.submittedAt.getTime());
    return {
      storeId, vendor: entryVendor, storeName, storeNumber, checkoutLines, drafts,
      invoiceDate: draft?.invoiceDate ?? invoiceDate,
      from: from ?? (submitted.length ? new Date(Math.min(...submitted)) : invoiceDate),
      to: to ?? (submitted.length ? new Date(Math.max(...submitted)) : invoiceDate),
      subtotal, tax, total,
    };
  }));

  // Use a stable ordering; signatures bind the exact source IDs, line identities,
  // values and outputs, not just the total (offsetting edits still require review).
  planned.sort((a, b) => a.storeId.localeCompare(b.storeId) || a.vendor.localeCompare(b.vendor));
  const fingerprint = createHash("sha256").update(JSON.stringify({ vendor, from, to, invoiceDate, planned })).digest("hex");
  return { planned, fingerprint };
}

export async function reviewInvoicesForWindow(args: BatchFilters) {
  const { planned, fingerprint } = await prisma.$transaction(
    (tx) => planInvoiceBatch(args, tx),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 60000 },
  );
  return {
    fingerprint,
    groups: planned.map(({ storeId, vendor, storeName, storeNumber, invoiceDate, checkoutLines, drafts, subtotal, tax, total }) => ({
      storeId, vendor, storeName, storeNumber, invoiceDate, subtotal, tax, total,
      checkoutCount: checkoutLines.length,
      partQuantity: checkoutLines.reduce((sum, line) => sum + line.quantity, 0)
        + drafts.reduce((sum, draft) => sum + draft.lines.reduce((count, line) => count + (line.checkoutId ? line.quantity : 0), 0), 0),
      manualQuantity: drafts.reduce((sum, draft) => sum + draft.lines.reduce((count, line) => count + (!line.checkoutId ? line.quantity : 0), 0), 0),
      draftCount: drafts.filter((invoice) => invoice.lines.every((line) => !line.checkoutId)).length,
      generatedDraftCount: drafts.filter((invoice) => invoice.lines.some((line) => line.checkoutId)).length,
      hasExistingDraft: drafts.length > 0,
    })),
  };
}

export async function createInvoicesForWindow(args: BatchFilters & {
  reviewedFingerprint: string;
  createdByUserId?: string | null;
}): Promise<{ results: Array<{ storeId: string; invoiceId: string; created: true }> }> {
  if (!/^[a-f0-9]{64}$/.test(args.reviewedFingerprint)) throw reviewChanged();
  try {
    return await prisma.$transaction(async (tx) => {
      const { planned, fingerprint } = await planInvoiceBatch(args, tx);
      if (!planned.length || planned.length > 200 || fingerprint !== args.reviewedFingerprint) throw reviewChanged();

      const results: Array<{ storeId: string; invoiceId: string; created: true }> = [];
      const issuedAt = new Date();
      for (const group of planned) {
        const base = group.drafts[0];
        const totals = {
          subtotal: fromCents(group.subtotal), taxTotal: fromCents(group.tax), total: fromCents(group.total),
        };
        let invoiceId = base?.id;
        if (invoiceId) {
          const extraDrafts = group.drafts.slice(1).map((draft) => draft.id);
          if (extraDrafts.length) {
            await tx.invoiceLine.updateMany({ where: { invoiceId: { in: extraDrafts } }, data: { invoiceId } });
            if (group.drafts.slice(1).some((draft) => draft.lines.some((line) => line.checkoutId))) {
              await tx.partsCheckoutTicket.updateMany({ where: { invoiceId: { in: extraDrafts } }, data: { invoiceId } });
            }
            await tx.invoice.deleteMany({ where: { id: { in: extraDrafts } } });
          }
          // Preserve existing draft date/supplier details and all stored line tax.
          await tx.invoice.update({ where: { id: invoiceId }, data: { ...totals, status: InvoiceStatus.ISSUED, issuedAt } });
        } else {
          const invoice = await tx.invoice.create({
            data: {
              vendor: group.vendor, vendorNumber: "N/A", storeId: group.storeId, storeName: group.storeName,
              storeNumber: group.storeNumber, billedTo: `${group.storeNumber} ${group.storeName}`,
              periodStart: group.from, periodEnd: group.to, invoiceDate: group.invoiceDate,
              createdByUserId: args.createdByUserId ?? null, status: InvoiceStatus.ISSUED, issuedAt, ...totals,
            },
            select: { id: true },
          });
          invoiceId = invoice.id;
        }
        const checkoutIds = group.checkoutLines.map((line) => line.checkoutId);
        if (checkoutIds.length) {
          const updated = await tx.partsCheckoutTicket.updateMany({
            where: { id: { in: checkoutIds }, status: PartsCheckoutStatus.OPEN, invoicedAt: null, voidedAt: null },
            data: { invoiceId, invoicedAt: new Date(), status: PartsCheckoutStatus.INVOICED },
          });
          if (updated.count !== checkoutIds.length) throw reviewChanged();
          await tx.invoiceLine.createMany({
            data: group.checkoutLines.map((line) => ({ ...line, invoiceId })),
          });
        }
        results.push({ storeId: group.storeId, invoiceId, created: true });
      }
      return { results };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2002")) {
      throw reviewChanged();
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Refresh cost snapshots on all open (not yet invoiced) tickets
// ---------------------------------------------------------------------------

export async function refreshOpenTicketCostSnapshots(): Promise<{
  updated: number;
  skipped: number;
}> {
  // Load all open, non-voided, non-invoiced tickets with their current item cost
  const tickets = await prisma.partsCheckoutTicket.findMany({
    where: {
      status: PartsCheckoutStatus.OPEN,
      invoicedAt: null,
      voidedAt: null,
    },
    select: {
      id: true,
      costSnapshot: true,
      item: { select: { cost: true } },
    },
    take: 20000,
  });

  let updated = 0;
  let skipped = 0;

  for (const ticket of tickets) {
    const currentCost = ticket.item?.cost ?? null;
    // Skip if item has no cost set
    if (currentCost === null || currentCost === undefined) {
      skipped++;
      continue;
    }

    const currentNum = Number(currentCost);
    const snapshotNum = ticket.costSnapshot !== null ? Number(ticket.costSnapshot) : null;

    // Skip if cost hasn't changed
    if (snapshotNum !== null && Math.abs(currentNum - snapshotNum) < 0.001) {
      skipped++;
      continue;
    }

    await prisma.partsCheckoutTicket.update({
      where: { id: ticket.id },
      data: { costSnapshot: currentCost },
    });

    updated++;
  }

  return { updated, skipped };
}
