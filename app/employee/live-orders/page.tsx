// app/employee/live-orders/page.tsx
import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { prisma } from "@/app/lib/prisma";
import { authOptions } from "@/app/lib/auth";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import LiveOrdersBoardControls from "@/app/components/LiveOrdersBoardControls";
import { OrderBoardFrame, OrderCard, OrderFact, OrderList } from "@/app/components/LiveOrdersBoardPresentation";
import { Permission, Role } from "@prisma/client";
import {
  buildLiveOrderWaiterMap,
  isUserWaitingForLiveOrder,
  setLiveOrderNotificationPreference,
} from "@/app/lib/live-order-notifications";
import { loadAppConfig } from "@/app/lib/app-config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type AppSession = {
  user?: {
    id?: string | null;
    email?: string | null;
    role?: Role | null;
    name?: string | null;
  } | null;
} | null;

async function requireLiveOrdersView() {
  const session = (await getServerSession(authOptions)) as AppSession;
  if (!session) redirect("/login");

  const perms = await loadUserPermissions(session);
  const ok = perms.allowAll || hasAnyPermission(perms, [Permission.VIEW_LIVE_ORDERS]);

  if (!ok) redirect("/");

  return { session, perms };
}

async function resolveSessionUserId(session: AppSession): Promise<string> {
  const id = session?.user?.id ?? null;
  if (id) return id;

  const email = session?.user?.email ?? null;
  if (!email) return "";

  const exact = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (exact?.id) return exact.id;

  const insensitive = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true },
  });
  return insensitive?.id ?? "";
}

function safeReturnToPathFromReferer(referer: string | null): string {
  if (!referer) return "/employee/live-orders";
  try {
    const url = new URL(referer);
    const path = `${url.pathname}${url.search}`;
    return path.startsWith("/") ? path : "/employee/live-orders";
  } catch {
    return "/employee/live-orders";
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

export default async function EmployeeLiveOrdersPage() {
  const { session } = await requireLiveOrdersView();
  const currentUserId = await resolveSessionUserId(session);
  if (!currentUserId) redirect("/");

  const { config: appConfig } = await loadAppConfig();
  const retentionDays = appConfig.liveOrdersAddedRetentionDays;

  async function toggleLiveOrderNotificationAction(formData: FormData) {
    "use server";

    const { session: actionSession } = await requireLiveOrdersView();
    const userId = await resolveSessionUserId(actionSession);
    if (!userId) throw new Error("Could not resolve your user id.");

    const orderId = String(formData.get("orderId") ?? "").trim();
    const enabled = String(formData.get("enabled") ?? "").trim() === "1";
    if (!orderId) throw new Error("Missing order id.");

    const existingUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, uiPreferences: true },
    });
    if (!existingUser) throw new Error("User not found.");

    await prisma.user.update({
      where: { id: userId },
      data: {
        uiPreferences: setLiveOrderNotificationPreference(existingUser.uiPreferences, orderId, enabled),
      },
    });

    revalidatePath("/employee/live-orders");
    revalidatePath("/admin/live-orders");

    const h = await headers();
    redirect(safeReturnToPathFromReferer(h.get("referer")));
  }

  const now = new Date();
  const retentionCutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

  const orders = await prisma.inventoryOrder.findMany({
    where: {
      hiddenFromUserLiveBoard: false,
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
    take: 200,
    select: {
      id: true,
      status: true,
      orderedAt: true,
      addedToInventoryAt: true,
      cancelledAt: true,
      cancelReason: true,
      quantity: true,
      item: { select: { sku: true, name: true } },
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


  const notificationPrefs = waitlistUsers.find((user) => user.id === currentUserId)?.uiPreferences;

  return (
    <OrderBoardFrame
      title="Live Orders"
      controls={<LiveOrdersBoardControls defaultEnabled defaultIntervalSec={30} />}
      header={<>
        <div>
          <h1 className="sp-route-title">Live Orders</h1>
          <p>Shows Ordered → Arrived → Added to Inventory. Added items stay visible here for {retentionDays} day{retentionDays === 1 ? "" : "s"}.</p>
        </div>
        <Link href="/">Home</Link>
      </>}
      empty="No visible orders."
    >
      {orders.length ? (
        <OrderList>
          {orders.map((order) => {
            const canSubscribe = order.status !== "ADDED_TO_INVENTORY" && order.status !== "CANCELLED";
            const currentUserWaiting = isUserWaitingForLiveOrder(notificationPrefs, order.id);
            const waiters = waitersByOrderId[order.id] ?? [];
            const removalDate = getLiveBoardRemovalDate(order, retentionDays);
            return (
              <OrderCard
                key={order.id}
                phase={order.status}
                name={order.item?.name ?? "—"}
                code={order.item?.sku ?? "—"}
                removal={removalDate ? fmtDate(removalDate) : undefined}
                reason={order.status === "CANCELLED" ? order.cancelReason || "No reason entered" : undefined}
                actionInteractive
                action={canSubscribe ? (
                    <form action={toggleLiveOrderNotificationAction}>
                      <input type="hidden" name="orderId" value={order.id} />
                      <input type="hidden" name="enabled" value={currentUserWaiting ? "0" : "1"} />
                      <button type="submit" aria-pressed={currentUserWaiting}>{currentUserWaiting ? "Waiting for updates" : "Notify me"}</button>
                    </form>
                  ) : (
                    <span>{order.status === "CANCELLED" ? "Cancelled" : "Already in stock"}</span>
                )}
              >
                <OrderFact label="Ordered">{fmtDate(order.orderedAt)}</OrderFact>
                <OrderFact label="Qty">{order.quantity}</OrderFact>
                <OrderFact label="Waiting users" interactive>{waiters.length ? waiters.map((waiter) => waiter.name).join(", ") : "No one is waiting for notifications yet."}</OrderFact>
              </OrderCard>
            );
          })}
        </OrderList>
      ) : null}
    </OrderBoardFrame>
  );
}
