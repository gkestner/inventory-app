// app/api/admin/items/search/route.ts
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/app/lib/prisma";
import { authOptions } from "@/app/lib/auth";
import { Permission } from "@prisma/client";
import { buildInventorySearchWhere } from "@/app/lib/inventory-search";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";

function toInt(v: string | null, fallback: number) {
  if (!v?.trim()) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.floor(n));
}

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const perms = await loadUserPermissions(session);
  const canSearchItems = perms.allowAll || hasAnyPermission(perms, [Permission.ADMIN_VIEW_ITEMS, Permission.ADMIN_EDIT_ITEMS]);
  if (!canSearchItems) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const url = new URL(req.url);
  const qRaw = (url.searchParams.get("q") ?? "").trim();
  const page = toInt(url.searchParams.get("page"), 1);
  const perPage = Math.min(100, toInt(url.searchParams.get("perPage"), 25));

  const where = buildInventorySearchWhere(qRaw, null);

  const [total, items] = await Promise.all([
    prisma.item.count({ where }),
    prisma.item.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * perPage,
      take: perPage,
      select: {
        id: true,
        labelNumber: true,
        sku: true,
        partNumber: true,
        vendor: true,
        name: true,
        description: true,
        category: true,
        cost: true,
        price: true,
        taxable: true,
        active: true,
        createdAt: true,
        updatedAt: true,
        manufacturer: true,
        orderFrom: true,
        webUrl: true,
        onHandQty: true,
        orderedQty: true,
        usedQty: true,
        minQty: true,
      },
    }),
  ]);

  const shaped = items.map((it) => ({
    ...it,
    cost: it.cost ? String(it.cost) : null,
    price: it.price ? String(it.price) : null,
    createdAt: it.createdAt.toISOString(),
    updatedAt: it.updatedAt.toISOString(),
  }));

  return NextResponse.json({ total, items: shaped, page, perPage });
}
