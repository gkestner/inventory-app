import type { PrismaClient } from "@prisma/client";

type VacationRoutingPreference = {
  enabled: boolean;
  forwardToUserIds: string[];
};

export async function notificationRoutedUserIds(userIds: string[], db: Pick<PrismaClient, "user">, skipVacationRouting = false): Promise<string[]> {
  const baseIds = Array.from(new Set(userIds.map((x) => String(x ?? "").trim()).filter(Boolean)));
  if (baseIds.length === 0) return [];

  const sourceUsers = db.user?.findMany
    ? await db.user.findMany({
        where: { id: { in: baseIds } },
        select: { id: true, active: true, uiPreferences: true },
      })
    : [];

  const sourceById = new Map(sourceUsers.map((u) => [u.id, u] as const));
  const candidateIds = new Set<string>();

  for (const baseId of baseIds) {
    const source = sourceById.get(baseId);
    if (source && !source.active) continue;

    const vacationRouting = parseVacationRoutingPreference(source?.uiPreferences);
    if (skipVacationRouting || !vacationRouting.enabled || vacationRouting.forwardToUserIds.length === 0) {
      candidateIds.add(baseId);
      continue;
    }

    for (const userId of vacationRouting.forwardToUserIds) {
      if (userId !== baseId) candidateIds.add(userId);
    }
  }

  if (candidateIds.size === 0) return [];
  const candidateList = Array.from(candidateIds);

  const activeCandidates = db.user?.findMany
    ? await db.user.findMany({
        where: { id: { in: candidateList }, active: true },
        select: { id: true, active: true, uiPreferences: true },
      })
    : candidateList.map((id) => ({ id, active: true, uiPreferences: null }));

  const activeCandidateIds = new Set(activeCandidates.map((u) => u.id));
  return candidateList.filter((userId) => activeCandidateIds.has(userId));
}

function parseVacationRoutingPreference(value: unknown): VacationRoutingPreference {
  const fallback: VacationRoutingPreference = { enabled: false, forwardToUserIds: [] };
  if (!value || typeof value !== "object" || Array.isArray(value)) return fallback;

  const root = value as Record<string, unknown>;
  const notifications = root.notifications;
  if (!notifications || typeof notifications !== "object" || Array.isArray(notifications)) return fallback;

  const routingRaw = (notifications as Record<string, unknown>).vacationRouting;
  if (!routingRaw || typeof routingRaw !== "object" || Array.isArray(routingRaw)) return fallback;

  const routing = routingRaw as Record<string, unknown>;
  const enabled = routing.enabled === true;
  const rawUsers = Array.isArray(routing.forwardToUserIds) ? routing.forwardToUserIds : [];
  const forwardToUserIds = Array.from(
    new Set(
      rawUsers
        .map((x) => String(x ?? "").trim())
        .filter((x) => x.length > 0)
    )
  );

  return { enabled, forwardToUserIds };
}
