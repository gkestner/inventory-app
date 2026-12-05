// app/admin/live-orders/page.tsx
import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { prisma } from "@/app/lib/prisma";
import { authOptions } from "@/app/lib/auth";
import { loadUserPermissions, hasAnyPermission } from "@/app/lib/permissions";
import LiveOrdersBoardControls from "@/app/components/LiveOrdersBoardControls";
import { OrderBoardFrame, OrderCard, OrderFact, OrderList, OrderVisibility } from "@/app/components/LiveOrdersBoardPresentation";
import { Permission, Role } from "@prisma/client";
import { buildLiveOrderWaiterMap } from "@/app/lib/live-order-notifications";
import { loadAppConfig } from "@/app/lib/app-config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type AdminSession = {
  user?: {
    id?: string | null;
    email?: string | null;
    role?: Role | null;
  } | null;
} | null;

async function requireLiveOrdersAccess() {
  const session = (await getServerSession(authOptions)) as AdminSession;
  if (!session) redirect("/login");

  const perms = await loadUserPermissions(session);
  const role = session?.user?.role ?? null;

  const canView =
    role === Role.ADMIN ||
    perms.allowAll ||
    hasAnyPermission(perms, [
      Permission.ADMIN_VIEW_ITEMS,
      Permission.ADMIN_VIEW_WORK_ORDERS,
      Permission.ADMIN_EDIT_WORK_ORDERS,
    ]);

  if (!canView) redirect("/");

  const canEdit =
    role === Role.ADMIN ||
    perms.allowAll ||
    hasAnyPermission(perms, [Permission.ADMIN_EDIT_ITEMS]);

  return { session, perms, canEdit };
}

function safeReturnToPathFromReferer(referer: string | null): string {
  if (!referer) return "/admin/live-orders";
  try {
    const u = new URL(referer);
    const path = `${u.pathname}${u.search}`;
    return path.startsWith("/") ? path : "/admin/live-orders";
  } catch {
    return "/admin/live-orders";
  }
}

function fmtDateTime(d: Date | null | undefined) {
  if (!d) return "—";
  try {
    return new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

function fmtDate(d: Date | null | undefined) {
  if (!d) return "—";
  try {
    return new Intl.DateTimeFormat("en-US", { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function getLiveBoardRemovalDate(
  order: { status: string; addedToInventoryAt: Date | null; cancelledAt?: Date | null; orderedAt: Date },
  retentionDays: number,
): Date | null {
  if (order.status !== "ADDED_TO_INVENTORY" && order.status !== "CANCELLED") return null;
  const anchor = order.status === "CANCELLED" ? order.cancelledAt ?? order.orderedAt : order.addedToInventoryAt ?? order.orderedAt;
  return new Date(anchor.getTime() + retentionDays * 24 * 60 * 60 * 1000);
}

function fmtMoney(v: unknown) {
  if (v == null) return "—";
  const s = String(v);
  const n = Number(s);
  if (!Number.isFinite(n)) return s;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

export default async function LiveOrdersPage() {
  const { canEdit } = await requireLiveOrdersAccess();
  const { config: appConfig } = await loadAppConfig();
  const retentionDays = appConfig.liveOrdersAddedRetentionDays;
  const retentionCutoff = new Date(new Date().getTime() - retentionDays * 24 * 60 * 60 * 1000);

  async function setHiddenFromUserBoardAction(formData: FormData) {
    "use server";
    const { canEdit: ok } = await requireLiveOrdersAccess();
    if (!ok) throw new Error("Forbidden");

    const id = String(formData.get("id") ?? "").trim();
    const nextHidden = String(formData.get("hidden") ?? "").trim() === "1";

    if (!id) throw new Error("Missing order id");

    await prisma.inventoryOrder.update({
      where: { id },
      data: { hiddenFromUserLiveBoard: nextHidden },
    });

    // refresh both boards
    revalidatePath("/admin/live-orders");
    revalidatePath("/employee/live-orders");

    const h = await headers();
    redirect(safeReturnToPathFromReferer(h.get("referer")));
  }

  const orders = await prisma.inventoryOrder.findMany({
    where: {
      OR: [
        { status: { in: ["ORDERED", "ARRIVED"] } },
        {
          status: "ADDED_TO_INVENTORY",
          OR: [
            { addedToInventoryAt: { gte: retentionCutoff } },
            {
              addedToInventoryAt: null,
              orderedAt: { gte: retentionCutoff },
            },
          ],
        },
        {
          status: "CANCELLED",
          OR: [
            { cancelledAt: { gte: retentionCutoff } },
            {
              cancelledAt: null,
              orderedAt: { gte: retentionCutoff },
            },
          ],
        },
      ],
    },
    orderBy: { orderedAt: "desc" },
    take: 100,
    include: {
      item: {
        select: {
          id: true,
          sku: true,
          partNumber: true,
          name: true,
          vendor: true,
          cost: true,
          price: true,
          active: true,
        },
      },
      forStore: {
        select: {
          id: true,
          name: true,
          locationNumber: true,
        },
      },
      forUser: {
        select: {
          id: true,
          name: true,
          email: true,
          active: true,
        },
      },
      createdByUser: {
        select: {
          id: true,
          name: true,
          email: true,
          active: true,
        },
      },
    },
  });

  const waitlistUsers = await prisma.user.findMany({
    where: { active: true },
    select: { id: true, name: true, uiPreferences: true },
  });
  const waitersByOrderId = buildLiveOrderWaiterMap(
    waitlistUsers,
    orders.map((order) => order.id),
  );


  return (
    <OrderBoardFrame
      title="Admin: Live Orders"
      controls={<LiveOrdersBoardControls defaultEnabled defaultIntervalSec={30} />}
      header={<>
        <div>
          <h1 className="sp-route-title">Admin: Live Orders</h1>
          <p>Shows the last 100 qualifying orders. Added-to-inventory rows stay visible for {retentionDays} day{retentionDays === 1 ? "" : "s"}. Use “Hide” to remove an order from the general-user Live Orders board.</p>
        </div>
        <nav aria-label="Admin Live Orders links"><Link href="/admin/inventory-orders">Order History</Link><Link href="/admin">Admin</Link></nav>
      </>}
      empty="No orders found."
    >
      {orders.length ? (
        <OrderList>
          {orders.map((order) => {
            const hidden = order.hiddenFromUserLiveBoard === true;
            const removalDate = getLiveBoardRemovalDate(order, retentionDays);
            const waiters = waitersByOrderId[order.id] ?? [];

            return (
              <OrderCard
                key={order.id}
                phase={order.status}
                name={order.item?.name ?? "—"}
                code={[order.item?.sku ?? "—", order.item?.partNumber].filter(Boolean).join(" · ")}
                removal={removalDate ? fmtDate(removalDate) : undefined}
                reason={order.status === "CANCELLED" ? order.cancelReason || "No reason entered" : undefined}
                action={canEdit ? (
                  <form action={setHiddenFromUserBoardAction}>
                    <input type="hidden" name="id" value={order.id} />
                    <input type="hidden" name="hidden" value={hidden ? "0" : "1"} />
                    <button type="submit" aria-label={`${hidden ? "Show" : "Hide"} ${order.item?.name ?? "order"} on user board`}>
                      {hidden ? "Show" : "Hide"}
                    </button>
                  </form>
                ) : null}
              >
                <OrderFact label="Ordered">{fmtDateTime(order.orderedAt)}</OrderFact>
                <OrderFact label="Qty">{order.quantity}</OrderFact>
                <OrderFact label="Store">{order.forStore?.name ?? "—"}{order.forStore?.locationNumber ? ` · #${order.forStore.locationNumber}` : ""}</OrderFact>
                <OrderFact label="For user">{order.forUser?.name ?? "—"}</OrderFact>
                <OrderFact label="Created by">{order.createdByUser?.name ?? "—"}</OrderFact>
                <OrderFact label="Unit">{fmtMoney(order.unitPrice)}</OrderFact>
                <OrderFact label="Shipping">{fmtMoney(order.shippingCost)}</OrderFact>
                <OrderFact label="Tax">{fmtMoney(order.taxCost)}</OrderFact>
                <OrderFact label="Waiting users">{waiters.length ? waiters.map((waiter) => waiter.name).join(", ") : "—"}</OrderFact>
                <OrderFact label="User board"><OrderVisibility hidden={hidden} /></OrderFact>
              </OrderCard>
            );
          })}
        </OrderList>
      ) : null}
    </OrderBoardFrame>
  );
}
