import type { Prisma } from "@prisma/client";
import { parseItemLabelNumberSearchTerm } from "./item-label-number";

export function inventoryParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function buildInventorySearchWhere(query: string, active: boolean | null): Prisma.ItemWhereInput {
  const terms = query.normalize("NFKC").trim().slice(0, 120);
  const clauses: Prisma.ItemWhereInput[] = active === null ? [] : [{ active }];
  if (!terms) return clauses.length ? { AND: clauses } : {};
  const tokens = terms.match(/[\p{L}\p{N}]+/gu);
  if (!tokens?.length) return { AND: [...clauses, { id: { in: [] } }] };
  for (const token of tokens) {
    const key = token.toLowerCase();
    const alternatives = [key];
    if (/^\p{L}+$/u.test(key) && key.length > 2) {
      alternatives.push(key.endsWith("s") && key.length > 3 ? key.slice(0, -1) : key + "s");
    }
    const matchText = alternatives.flatMap((value) => {
      const term = { contains: value, mode: "insensitive" as const };
      return [{ id: term }, { sku: term }, { partNumber: term }, { name: term }, { category: term },
        { description: term }, { manufacturer: term }, { orderFrom: term }, { webUrl: term }];
    });
    const labelNumber = parseItemLabelNumberSearchTerm(key);
    clauses.push({ OR: [...matchText, ...(labelNumber === null ? [] : [{ labelNumber }])] });
  }
  return { AND: clauses };
}

export function inventoryCommentRedirect(value: FormDataEntryValue | null, status: "saved" | "cleared" | "not-saved"): string {
  const candidate = typeof value === "string" && /^\/inventory(?:\?|$)/.test(value) ? value : "/inventory";
  const url = new URL(candidate, "https://local.invalid");
  url.searchParams.set("commentStatus", status);
  return "/inventory?" + url.searchParams.toString();
}
