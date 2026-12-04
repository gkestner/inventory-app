import type { InvoiceVendor, Prisma } from "@prisma/client";
import { parseItemLabelNumberSearchTerm } from "./item-label-number";

export function inventoryParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const itemSearchFields = ["id", "sku", "partNumber", "name", "category", "description", "manufacturer", "orderFrom", "webUrl"] as const;
type ItemSearchField = typeof itemSearchFields[number];
type InventoryTextItem = Partial<Record<ItemSearchField | "vendor" | "labelNumber", unknown>>;
type ItemSearchOptions = { fields?: readonly ItemSearchField[]; includeVendor?: boolean };
const vendors = ["SUCCESS_PLUS", "AMERICAN_PLUS"] satisfies InvoiceVendor[];

function searchText(value: string): string {
  return value.normalize("NFKC").trim().slice(0, 120);
}

/** Commas and spaces are separators; all non-empty terms must match. An exact ITEM# label still works. */
export function parseInventoryItemSearch(query: string): string[] {
  const normalized = searchText(query).toLowerCase().replace(/\bitem\s*#\s*(?=\d)/gu, "");
  return [...new Set(normalized.match(/[\p{L}\p{N}]+/gu) ?? [])];
}

function exactLabelNumber(term: string): number | null {
  const value = parseItemLabelNumberSearchTerm(term);
  return value !== null && value <= 2_147_483_647 ? value : null;
}

export function buildInventorySearchConditions(query: string, options: ItemSearchOptions = {}): Prisma.ItemWhereInput[] {
  const tokens = parseInventoryItemSearch(query);
  if (tokens.length === 0) return searchText(query) ? [{ id: { in: [] } }] : [];
  const fields = options.fields ?? itemSearchFields;

  return tokens.map((term) => {
    const text = { contains: term, mode: "insensitive" as const };
    const labelNumber = exactLabelNumber(term);
    const matchingVendors = options.includeVendor === false ? [] : vendors.filter((v) => v.toLowerCase().includes(term));
    const alternatives: Prisma.ItemWhereInput[] = fields.map((key) => ({ [key]: text }));
    if (labelNumber !== null) alternatives.push({ labelNumber });
    if (matchingVendors.length) alternatives.push({ vendor: { in: matchingVendors } });
    return { OR: alternatives };
  });
}

export function buildInventorySearchWhere(query: string, active: boolean | null, options: ItemSearchOptions = {}): Prisma.ItemWhereInput {
  const clauses: Prisma.ItemWhereInput[] = active === null ? [] : [{ active }];
  clauses.push(...buildInventorySearchConditions(query, options));
  return clauses.length > 0 ? { AND: clauses } : {};
}

function fieldContains(value: unknown, term: string): boolean {
  return typeof value === "string" || typeof value === "number"
    ? String(value).normalize("NFKC").toLowerCase().includes(term)
    : false;
}

/** Same all-term behavior for already scoped results and pickers. */
export function inventoryItemSearchMatches(item: InventoryTextItem, query: string, options: ItemSearchOptions = {}): boolean {
  const tokens = parseInventoryItemSearch(query);
  if (!tokens.length) return !searchText(query);
  return tokens.every((term) => {
    const label = exactLabelNumber(term);
    return (options.fields ?? itemSearchFields).some((field) => fieldContains(item[field], term)) ||
      (options.includeVendor !== false && fieldContains(item.vendor, term)) ||
      (label !== null && Number(item.labelNumber) === label);
  });
}

/** Match every term within a single dedicated field, such as the SKU filter. */
export function inventoryTextSearchMatches(value: unknown, query: string): boolean {
  const tokens = parseInventoryItemSearch(query);
  return tokens.length ? tokens.every((term) => fieldContains(value, term)) : !searchText(query);
}

/** For a dedicated text-only filter such as SKU or part number. */
export function buildInventoryTextSearchConditions(query: string): Prisma.StringFilter[] {
  return parseInventoryItemSearch(query).map((term) => ({ contains: term, mode: "insensitive" }));
}

export function inventoryCommentRedirect(value: FormDataEntryValue | null, status: "saved" | "cleared" | "not-saved"): string {
  const candidate = typeof value === "string" && /^\/inventory(?:\?|$)/.test(value) ? value : "/inventory";
  const url = new URL(candidate, "https://local.invalid");
  url.searchParams.set("commentStatus", status);
  return "/inventory?" + url.searchParams.toString();
}
