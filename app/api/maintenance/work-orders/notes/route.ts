import { getServerSession } from "next-auth";
import { authOptions } from "@/app/lib/auth";
import { canAccessAdmin } from "@/app/lib/admin-access";
import { loadUserPermissions } from "@/app/lib/permissions";
import { prisma } from "@/app/lib/prisma";
import { saveWorkOrderNotes } from "@/app/lib/work-order-notes";
import { canSaveWorkOrderNotes } from "@/app/lib/work-order-notes-access";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if ((origin && origin !== new URL(req.url).origin) || !req.headers.get("content-type")?.startsWith("application/json")) {
    return json({ error: "Invalid request." }, 403);
  }
  try {
    const session = await getServerSession(authOptions);
    const email = session?.user?.email?.trim().toLowerCase();
    if (!session || !email) return json({ error: "Sign in again to sync your notes." }, 401);
    const actor = await prisma.user.findUnique({ where: { email }, select: { id: true, active: true, role: true } });
    if (!actor?.active) return json({ error: "Sign in again to sync your notes." }, 401);

    const body = await req.json().catch(() => null);
    if (!body || typeof body.workOrderId !== "string" || !body.workOrderId.trim() ||
        typeof body.notes !== "string" || typeof body.baseNotes !== "string" ||
        body.notes.length > 200000 || body.baseNotes.length > 200000 ||
        !["edit", "complete", "admin"].includes(body.mode)) return json({ error: "Invalid notes request." }, 400);

    const freshSession = { ...session, user: { ...session.user, id: actor.id, role: actor.role } };
    const permissions = await loadUserPermissions(freshSession);
    const adminAccess = body.mode === "admin" && await canAccessAdmin(freshSession);

    const result = await prisma.$transaction(async (tx) => {
      const wo = await tx.workOrder.findUnique({
        where: { id: body.workOrderId },
        select: { createdByUserId: true, status: true, endTime: true },
      });
      if (!wo || !canSaveWorkOrderNotes({
        actorUserId: actor.id, ownerUserId: wo.createdByUserId, status: wo.status,
        endTime: wo.endTime, mode: body.mode, permissions, adminAccess,
      })) return null;
      const unrestricted = permissions.allowAll || adminAccess;
      return saveWorkOrderNotes(tx, body.workOrderId, body.notes, body.baseNotes, {
        actorUserId: actor.id,
        ...(!unrestricted ? {
          createdByUserId: actor.id,
          statuses: body.mode === "complete" ? ["DRAFT"] : ["DRAFT", "SUBMITTED"],
          openOnly: body.mode === "complete",
        } : {}),
      });
    });
    if (!result) return json({ error: "This work order is no longer available for editing." }, 403);
    return json(result, result.saved ? 200 : 409);
  } catch (error) {
    console.error("Work order notes autosave failed:", error instanceof Error ? error.message : "Unknown error");
    return json({ error: "Unable to sync notes. Retrying when connected." }, 500);
  }
}
