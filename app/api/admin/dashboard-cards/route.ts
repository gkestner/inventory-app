import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { ADMIN_ENTRY_PERMISSIONS } from "@/app/lib/admin-access";
import { authOptions } from "@/app/lib/auth";
import { loadUserPermissions } from "@/app/lib/permissions";
import { isDemoModeActiveForRequest, prisma } from "@/app/lib/prisma";
import { getAdminTools, permitsTool } from "@/app/admin/components/admin-tool-catalog";
import { dashboardMetricPermissions } from "@/app/admin/components/dashboard-access";
import { allowedDashboardCards, dashboardPreferenceKey, normalizeDashboardCards } from "@/app/admin/components/dashboard-cards";

export async function PUT(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Sign in again to save your dashboard." }, { status: 401 });
  const perms = await loadUserPermissions(session);
  if (!perms.userId || !permitsTool(perms, ADMIN_ENTRY_PERMISSIONS)) {
    return NextResponse.json({ error: "You don't have access to customize this dashboard." }, { status: 403 });
  }
  if (await isDemoModeActiveForRequest()) {
    return NextResponse.json({ error: "Dashboard changes aren't saved in demo mode." }, { status: 403 });
  }

  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid card settings." }, { status: 400 });
  }
  const cards = normalizeDashboardCards(body);
  if (!cards) return NextResponse.json({ error: "Check the card settings and try again." }, { status: 400 });

  const links = new Set(getAdminTools(perms).map((tool) => tool.href));
  if (allowedDashboardCards(cards, dashboardMetricPermissions(perms), links).length !== cards.length) {
    return NextResponse.json({ error: "One of these cards is no longer available to your account." }, { status: 403 });
  }

  // Update just this key so theme, sidebar, and other settings aren't replaced.
  const updated = await prisma.$executeRaw`
    UPDATE "User"
    SET "uiPreferences" = jsonb_set(
      CASE WHEN jsonb_typeof("uiPreferences"::jsonb) = 'object' THEN "uiPreferences"::jsonb ELSE '{}'::jsonb END,
      ARRAY[${dashboardPreferenceKey}]::text[],
      ${JSON.stringify(cards)}::jsonb
    )
    WHERE id = ${perms.userId} AND active = true
  `;
  if (updated !== 1) return NextResponse.json({ error: "Dashboard settings couldn't be saved." }, { status: 409 });
  return NextResponse.json({ ok: true });
}
