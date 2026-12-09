import { notificationRoutedUserIds } from "@/app/lib/notification-user-routing";
import { prisma } from "@/app/lib/prisma";
import { scheduleNotificationEmails } from "@/app/lib/notification-email";
import { loadNotificationOversightRecipients } from "@/app/lib/notification-oversight";
import { notificationEmailRecipientPlan } from "@/app/lib/notification-oversight-rules";
import { Prisma, type Permission, type PrismaClient } from "@prisma/client";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import {
  RECEIVE_NOTIFICATION_CYCLE_COUNTS,
  RECEIVE_NOTIFICATION_MAINTENANCE_REQUESTS,
  RECEIVE_NOTIFICATION_TEMPERATURE_ALERTS,
  RECEIVE_NOTIFICATION_WORK_ORDER_SCHEDULES,
} from "@/app/lib/permission-constants";

type AnyRecord = Record<string, unknown>;

export type CompatDb = {
  pmSchedule?: {
    findMany: (args?: AnyRecord) => Promise<any[]>;
    create: (args: AnyRecord) => Promise<any>;
    update: (args: AnyRecord) => Promise<any>;
    delete: (args: AnyRecord) => Promise<any>;
  };
  auditLog?: {
    findMany: (args?: AnyRecord) => Promise<any[]>;
    create: (args: AnyRecord) => Promise<any>;
  };
  savedView?: {
    findMany: (args?: AnyRecord) => Promise<any[]>;
    create: (args: AnyRecord) => Promise<any>;
    delete: (args: AnyRecord) => Promise<any>;
  };
  notification?: Pick<PrismaClient["notification"], "findMany" | "create" | "updateMany" | "delete" | "deleteMany">;
  user?: {
    findMany: (args?: AnyRecord) => Promise<Array<{ id: string; active: boolean; uiPreferences: unknown }>>;
  };
  workOrderAttachment?: {
    findMany: (args?: AnyRecord) => Promise<any[]>;
    create: (args: AnyRecord) => Promise<any>;
  };
  cycleCountSession?: {
    findMany: (args?: AnyRecord) => Promise<any[]>;
    create: (args: AnyRecord) => Promise<any>;
    update: (args: AnyRecord) => Promise<any>;
  };
  cycleCountItem?: {
    findMany: (args?: AnyRecord) => Promise<any[]>;
    upsert: (args: AnyRecord) => Promise<any>;
  };
};

export function getCompatDb(): CompatDb {
  return prisma as unknown as CompatDb;
}

export async function createAuditLog(args: {
  actorUserId?: string | null;
  module: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  workOrderId?: string | null;
  message?: string | null;
  metadata?: unknown;
}) {
  const db = getCompatDb();
  if (!db.auditLog?.create) return;

  await db.auditLog.create({
    data: {
      actorUserId: args.actorUserId ?? null,
      module: args.module,
      action: args.action,
      entityType: args.entityType,
      entityId: args.entityId ?? null,
      workOrderId: args.workOrderId ?? null,
      message: args.message ?? null,
      metadata: (args.metadata ?? null) as any,
    },
  });
}

export async function createNotification(args: {
  userId: string;
  title: string;
  body?: string;
  href?: string;
  type?: "WORK_ORDER" | "SCHEDULER" | "CYCLE_COUNT" | "SYSTEM" | "TEMPERATURE_ALERT";
  requiredPermission?: Permission;
}) {
  await createNotificationForUsers({
    userIds: [args.userId],
    title: args.title,
    body: args.body,
    href: args.href,
    type: args.type,
    requiredPermission: args.requiredPermission,
  });
}

export async function createNotificationForUsers(args: {
  userIds: string[];
  title: string;
  body?: string;
  href?: string;
  type?: "WORK_ORDER" | "SCHEDULER" | "CYCLE_COUNT" | "SYSTEM" | "TEMPERATURE_ALERT";
  requiredPermission?: Permission;
  dedupeKey?: string;
  reminderOccurrenceId?: string;
  complianceReminderLocationId?: string;
}, options?: { tx?: Prisma.TransactionClient; scheduleEmails?: boolean; skipVacationRouting?: boolean }): Promise<string[]> {
  const db = options?.tx ?? prisma;
  if (!db.notification?.create) return [];

  const recipientIds = await resolveNotificationRecipients(args.userIds, args.requiredPermission, db, options?.skipVacationRouting);
  if (recipientIds.length === 0) return [];

  const preferences = await db.user.findMany({
    where: { id: { in: recipientIds } },
    select: { id: true, notificationEmailEnabled: true },
  });
  const emailEnabledById = new Map(preferences.map((user) => [user.id, user.notificationEmailEnabled]));
  const observers = await loadNotificationOversightRecipients(db);
  const notificationIds: string[] = [];
  for (const userId of recipientIds) {
    // Transactional reminder callers hold their section/list lock. Check a
    // previous cycle before inserting so a duplicate does not abort their tx.
    if (options?.tx && args.dedupeKey) {
      const existing = await db.notification.findUnique({ where: { userId_dedupeKey: { userId, dedupeKey: args.dedupeKey } }, select: { id: true } });
      if (existing) continue;
    }
    try {
      const notification = await db.notification.create({
        data: {
          userId,
          title: args.title,
          body: args.body ?? null,
          href: args.href ?? null,
          type: args.type ?? "SYSTEM",
          dedupeKey: args.dedupeKey ?? null,
          reminderOccurrenceId: args.reminderOccurrenceId ?? null,
          complianceReminderLocationId: args.complianceReminderLocationId ?? null,
          // A notification and its outbox job always commit together.
          emailDeliveries: { create: notificationEmailRecipientPlan({ id: userId, notificationEmailEnabled: emailEnabledById.get(userId) !== false }, observers) },
        },
        select: { id: true },
      });
      notificationIds.push(notification.id);
    } catch (error) {
      // Standalone inserts are their own transactions. Do not swallow a unique
      // violation inside a caller's transaction, which PostgreSQL has aborted.
      if (!options?.tx && args.dedupeKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const existing = await db.notification.findUnique({ where: { userId_dedupeKey: { userId, dedupeKey: args.dedupeKey } }, select: { id: true } });
        if (existing) continue;
      }
      throw error;
    }
  }

  if (options?.scheduleEmails !== false) scheduleNotificationEmails(notificationIds);
  return notificationIds;
}

async function resolveNotificationRecipients(userIds: string[], requiredPermission: Permission | undefined, db: Pick<PrismaClient, "user">, skipVacationRouting = false): Promise<string[]> {
  const candidates = await notificationRoutedUserIds(userIds, db, skipVacationRouting);
  if (!requiredPermission) return candidates;
  const permitted: string[] = [];
  for (const userId of candidates) if (await canUserReceiveNotification(userId, requiredPermission)) permitted.push(userId);
  return permitted;
}

const NOTIFICATION_GATE_PERMISSIONS: Permission[] = [
  RECEIVE_NOTIFICATION_MAINTENANCE_REQUESTS,
  RECEIVE_NOTIFICATION_TEMPERATURE_ALERTS,
  RECEIVE_NOTIFICATION_WORK_ORDER_SCHEDULES,
  RECEIVE_NOTIFICATION_CYCLE_COUNTS,
];

async function canUserReceiveNotification(userId: string, requiredPermission?: Permission): Promise<boolean> {
  if (!requiredPermission) return true;

  const perms = await loadUserPermissions({ user: { id: userId } });
  if (perms.allowAll) return true;

  // Backward compatibility: if no notification routing permissions are assigned,
  // continue delivering notifications as before.
  const hasAnyRoutingPreference = hasAnyPermission(perms, NOTIFICATION_GATE_PERMISSIONS);
  if (!hasAnyRoutingPreference) return true;

  return hasAnyPermission(perms, [requiredPermission]);
}

export function getGcsConfig() {
  return {
    projectId: process.env.GCS_PROJECT_ID?.trim() || "",
    bucket: process.env.GCS_BUCKET?.trim() || "",
    basePath: process.env.GCS_BASE_PATH?.trim() || "work-order-attachments/",
  };
}
