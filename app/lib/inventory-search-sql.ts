import { Prisma } from "@prisma/client";
import { parseItemLabelNumberSearchTerm } from "./item-label-number";
import { parseInventoryItemSearch } from "./inventory-search";

// Shared by inventory reports and their Excel queries. The Item alias is always "i";
// use bound parameters, never interpolate a user-controlled SQL identifier or pattern.
const SEARCH_COLUMNS = [
  Prisma.sql`i."id"`, Prisma.sql`i."sku"`, Prisma.sql`i."partNumber"`,
  Prisma.sql`i."name"`, Prisma.sql`i."category"`, Prisma.sql`i."description"`,
  Prisma.sql`i."manufacturer"`, Prisma.sql`i."orderFrom"`, Prisma.sql`i."webUrl"`,
  Prisma.sql`i."vendor"::text`,
];

export function inventorySearchSql(query: string): Prisma.Sql {
  const terms = parseInventoryItemSearch(query);
  if (!terms.length) return query.trim() ? Prisma.sql`FALSE` : Prisma.sql`TRUE`;

  return Prisma.join(terms.map((term) => {
    const matches = SEARCH_COLUMNS.map((column) =>
      Prisma.sql`STRPOS(LOWER(COALESCE(${column}, '')), ${term}) > 0`);
    const labelNumber = parseItemLabelNumberSearchTerm(term);
    if (labelNumber !== null && labelNumber <= 2_147_483_647) {
      matches.push(Prisma.sql`i."labelNumber" = ${labelNumber}`);
    }
    return Prisma.sql`(${Prisma.join(matches, " OR ")})`;
  }), " AND ");
}
