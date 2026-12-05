// app/maintenance/work-orders/page.tsx
import type { CSSProperties } from "react";
import { getServerSession } from "next-auth";
import { redirect, unstable_rethrow } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/app/lib/prisma";
import { canViewMaintenanceInventory, maintenanceInventoryPath } from "@/app/lib/maintenance-inventory";
import { VIEW_MAINTENANCE_REQUESTS, ADMIN_VIEW_MAINTENANCE_REQUESTS } from "@/app/lib/permission-constants";
import { changeTechnicianStore, technicianAssignedJobs, technicianStartingMileage, validTechnicianCarryover } from "./technician-workflow";
import TechnicianStoreSwitch from "./TechnicianStoreSwitch";
import { authOptions } from "@/app/lib/auth";
import { isSchemaOrDbNotReadyError } from "@/app/lib/prisma-schema-compat";
import { Permission, Role, WorkOrderPingEvent } from "@prisma/client";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import WorkOrderEquipmentSelector from "@/app/components/WorkOrderEquipmentSelector";
import WorkOrderNotes from "@/app/components/WorkOrderNotes";
import { NOTES_CONFLICT_MESSAGE, saveWorkOrderFormNotes } from "@/app/lib/work-order-notes";
import {
  canKeepOrAssignWorkOrderLocation,
  parseWorkOrderHistoryAnchor,
  workOrderHistoryHref,
  workOrderHistoryOrder,
  workOrderHistoryPageSize,
  workOrderHistoryWhere,
} from "@/app/lib/work-order-history-list";
import { workOrderCompletionErrorPath, workOrderCompletionMileage, type WorkOrderCompletionRecovery } from "@/app/lib/work-order-completion";
import {
  type WorkOrderChecklistTx,
  type WorkOrderEquipmentArea as SharedEquipmentArea,
  type WorkOrderEquipmentAreaDb,
  buildChecklistItemIdSet,
  formatChecklistSelectionSummary,
  formatWorkOrderEquipmentAreaLabelWithLegacy,
  groupChecklistItemsByArea,
  groupChecklistSelectionsByWorkOrder,
  isLegacyWorkOrderEquipmentArea,
  listChecklistItems,
  listWorkOrderEquipmentCategories,
  listChecklistSelectionsForWorkOrders,
  parseChecklistItemIds,
  parseWorkOrderEquipmentAreas,
  syncWorkOrderChecklistSelections,
} from "@/app/lib/work-order-equipment";

export const dynamic = "force-dynamic";

const TZ = "America/New_York";
const CANONICAL_RETURN = "/work-orders";

type SessionShape = {
  user?: {
    email?: string | null;
    role?: Role | null;
  } | null;
} | null;

type SearchParams = WorkOrderCompletionRecovery & { olderThan?: string | string[] };

function getCompleteWorkOrderErrorMessage(error: unknown, clearCarryover: boolean): string {
  if (isSchemaOrDbNotReadyError(error)) {
    return "Recent work order updates are still deploying. Try again in a minute.";
  }

  if (error instanceof Error) {
    switch (error.message) {
      case "Missing work order id":
        return "Missing work order id.";
      case "Enter a valid ending odometer reading (whole miles).":
      case "Notes are required when Equipment Area 'Other' is selected.":
      case NOTES_CONFLICT_MESSAGE:
        return error.message;
      case "Work order not found.":
        return "Work order not found.";
      case "Work order is already ended.":
        return "This work order was already ended. Refresh the page.";
      default:
        break;
    }
  }

  return clearCarryover ? "Failed to end the day. Please try again." : "Failed to end the work order. Please try again.";
}

async function runCompleteWorkOrderAction(formData: FormData, options: { clearCarryover: boolean }) {
  const { clearCarryover } = options;

  try {
    const session = (await getServerSession(authOptions)) as SessionShape;
    await requireWorkOrdersSubmitOwn(session);

    const email = (session?.user?.email ?? "").toLowerCase().trim();
    const me = await prisma.user.findUnique({ where: { email }, select: { id: true, active: true } });
    if (!me || !me.active) redirect("/login");

    const id = String(formData.get("id") ?? "").trim();
    if (!id) throw new Error("Missing work order id");

    const endingMileage = technicianStartingMileage(formData.get("endingMileage"), null);
    if (endingMileage === null) throw new Error("Enter a valid ending odometer reading (whole miles).");
    const nextWorkOrderStartingMileage = clearCarryover ? null : endingMileage;
    const notes = String(formData.get("notes") ?? "");
    const areas = parseAreas(formData);
    const checklistItemIds = parseChecklistItemIds(formData);

    requireNotesWhenOtherAreaSelected(areas, notes);

    await prisma.$transaction(async (tx) => {
      const wo = await tx.workOrder.findUnique({
        where: { id },
        select: { id: true, locationId: true, createdByUserId: true, status: true, endTime: true },
      });
      if (!wo || wo.createdByUserId !== me.id) throw new Error("Work order not found.");
      if (wo.status !== "DRAFT" || wo.endTime !== null) throw new Error("Work order is already ended.");

      await saveWorkOrderFormNotes(tx, id, formData, me.id);
      const completed = await tx.workOrder.update({
        where: { id },
        select: { locationId: true },
        data: {
          endTime: new Date(),
          endingMileage,
          status: "SUBMITTED",
        },
      });

      await tx.workOrderEquipmentArea.deleteMany({ where: { workOrderId: id } });
      if (areas.length > 0) {
        await tx.workOrderEquipmentArea.createMany({
          data: areas.map((area) => ({ workOrderId: id, area })),
        });
      }

      await syncWorkOrderChecklistSelections(tx as unknown as WorkOrderChecklistTx, {
        workOrderId: id,
        areas,
        checklistItemIds,
      });

      await tx.workOrderPing.create({
        data: {
          workOrderId: id,
          locationId: completed.locationId,
          actorUserId: me.id,
          event: WorkOrderPingEvent.STOPPED,
          note: clearCarryover ? "Work day ended." : "Work order stopped.",
        },
      });

      try {
        await tx.user.update({
          where: { id: me.id },
          data: { nextWorkOrderStartingMileage },
        });
      } catch (error) {
        if (!isSchemaOrDbNotReadyError(error)) throw error;
      }
    });

    revalidatePath("/work-orders");
    revalidatePath("/maintenance/work-orders");
    redirect(CANONICAL_RETURN);
  } catch (error) {
    unstable_rethrow(error);
    console.error("completeWorkOrderAction failed:", error);
    redirect(workOrderCompletionErrorPath(getCompleteWorkOrderErrorMessage(error, clearCarryover), formData));
  }
}

function requireSession(session: SessionShape) {
  if (!session) redirect("/login");
  const email = session.user?.email ?? null;
  if (!email) redirect("/login");
}

// ✅ No role bypass: permissions control access now.
function roleBypassesPermissions(): boolean {
  return false;
}

async function requireWorkOrdersView(session: SessionShape) {
  requireSession(session);
  if (roleBypassesPermissions()) return;

  const perms = await loadUserPermissions(session);
  if (perms.allowAll) return;

  const ok = hasAnyPermission(perms, [Permission.VIEW_WORK_ORDERS]);
  if (!ok) redirect("/maintenance");
}

async function requireWorkOrdersCreate(session: SessionShape) {
  requireSession(session);
  if (roleBypassesPermissions()) return;

  const perms = await loadUserPermissions(session);
  if (perms.allowAll) return;

  const ok = hasAnyPermission(perms, [Permission.CREATE_WORK_ORDERS]);
  if (!ok) redirect("/maintenance");
}

async function requireWorkOrdersSubmitOwn(session: SessionShape) {
  requireSession(session);
  if (roleBypassesPermissions()) return;

  const perms = await loadUserPermissions(session);
  if (perms.allowAll) return;

  const ok = hasAnyPermission(perms, [Permission.SUBMIT_OWN_WORK_ORDERS]);
  if (!ok) redirect("/maintenance");
}

/**
 * Edit own work orders requires UPDATE_OWN_WORK_ORDERS now.
 * Ownership is still enforced inside the server actions (createdByUserId === me.id).
 */
async function requireWorkOrdersUpdateOwn(session: SessionShape) {
  requireSession(session);
  if (roleBypassesPermissions()) return;

  const perms = await loadUserPermissions(session);
  if (perms.allowAll) return;

  const ok = hasAnyPermission(perms, [Permission.UPDATE_OWN_WORK_ORDERS]);
  if (!ok) redirect("/maintenance");
}

type WorkOrderStatus = "DRAFT" | "SUBMITTED" | "FINALIZED";
type EquipmentArea = SharedEquipmentArea;
type EquipmentAreaDb = WorkOrderEquipmentAreaDb;

type WorkOrdersMeRow = {
  id: string;
  active: boolean;
  role: Role | null;
  nextWorkOrderStartingMileage: number | null;
  locationId: string | null;
  location: { id: string; name: string; active: boolean; receiptEnabled: boolean } | null;
  allowedLocations: Array<{
    locationId: string;
    isPrimary: boolean;
    sortOrder: number;
    location: { id: string; name: string; active: boolean; receiptEnabled: boolean } | null;
  }>;
};

function isLegacyArea(a: EquipmentAreaDb): boolean {
  return isLegacyWorkOrderEquipmentArea(a);
}

function parseAreas(formData: FormData): EquipmentArea[] {
  return parseWorkOrderEquipmentAreas(formData);
}

function requireNotesWhenOtherAreaSelected(areas: EquipmentArea[], notes: string) {
  if (!areas.includes("OTHER")) return;
  if (notes.trim().length > 0) return;
  throw new Error("Notes are required when Equipment Area 'Other' is selected.");
}

function parseOptionalInt(v: FormDataEntryValue | null): number | null {
  if (!v || typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n);
}

function parseOptionalDateTimeLocal(v: FormDataEntryValue | null): Date | null {
  if (!v || typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function fmtForDatetimeLocal(d: Date | null): string {
  if (!d) return "";
  const x = new Date(d);
  const y = x.getFullYear();
  const mo = String(x.getMonth() + 1).padStart(2, "0");
  const da = String(x.getDate()).padStart(2, "0");
  const h = String(x.getHours()).padStart(2, "0");
  const mi = String(x.getMinutes()).padStart(2, "0");
  return `${y}-${mo}-${da}T${h}:${mi}`;
}

function fmtLocal(d: Date | null): string {
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(d));
}

function formatAreaLabelWithLegacy(area: EquipmentAreaDb): string {
  return formatWorkOrderEquipmentAreaLabelWithLegacy(area);
}

function statusLabel(s: WorkOrderStatus): string {
  if (s === "DRAFT") return "IN PROGRESS";
  if (s === "SUBMITTED") return "PENDING";
  if (s === "FINALIZED") return "ARCHIVED";
  return s;
}

async function findWorkOrdersMe(email: string): Promise<WorkOrdersMeRow | null> {
  const baseSelect = {
    id: true,
    active: true,
    role: true,
    locationId: true,
    location: { select: { id: true, name: true, active: true, receiptEnabled: true } },
    allowedLocations: {
      orderBy: [{ isPrimary: "desc" as const }, { sortOrder: "asc" as const }, { location: { name: "asc" as const } }],
      select: {
        locationId: true,
        isPrimary: true,
        sortOrder: true,
        location: { select: { id: true, name: true, active: true, receiptEnabled: true } },
      },
    },
  };

  try {
    return (await prisma.user.findUnique({
      where: { email },
      select: {
        ...baseSelect,
        nextWorkOrderStartingMileage: true,
      },
    })) as WorkOrdersMeRow | null;
  } catch (error) {
    if (!isSchemaOrDbNotReadyError(error)) throw error;

    const fallback = await prisma.user.findUnique({ where: { email }, select: baseSelect });
    if (!fallback) return null;
    return { ...fallback, nextWorkOrderStartingMileage: null };
  }
}

export default async function MaintenanceWorkOrdersPage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const session = (await getServerSession(authOptions)) as SessionShape;
  await requireWorkOrdersView(session);

  const sp = (await searchParams) ?? {};
  const err = String(sp.err ?? "").trim();

  const email = (session?.user?.email ?? "").toLowerCase().trim();

  const perms = await loadUserPermissions(session);
  const allowAll = !!perms.allowAll;
  const bypass = roleBypassesPermissions();

  const canCreate = bypass || allowAll || hasAnyPermission(perms, [Permission.CREATE_WORK_ORDERS]);
  const canSubmitOwn = bypass || allowAll || hasAnyPermission(perms, [Permission.SUBMIT_OWN_WORK_ORDERS]);
  const canUpdateOwn = bypass || allowAll || hasAnyPermission(perms, [Permission.UPDATE_OWN_WORK_ORDERS]);

  const me = await findWorkOrdersMe(email);

  if (!me || !me.active) redirect("/login");

  const allowedLocations: Array<{ id: string; name: string; source: "PRIMARY" | "OPTIONAL" }> = [];
  const seen = new Set<string>();

  if (me.location?.active && me.location.receiptEnabled) {
    seen.add(me.location.id);
    allowedLocations.push({ id: me.location.id, name: me.location.name, source: "PRIMARY" });
  }

  for (const ul of me.allowedLocations) {
    if (!ul.location) continue;
    if (!ul.location.active || !ul.location.receiptEnabled) continue;
    if (seen.has(ul.location.id)) continue;
    seen.add(ul.location.id);
    allowedLocations.push({ id: ul.location.id, name: ul.location.name, source: ul.isPrimary ? "PRIMARY" : "OPTIONAL" });
  }

  const inProgress = await prisma.workOrder.findFirst({
    where: {
      createdByUserId: me.id,
      status: "DRAFT",
      endTime: null,
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      workOrderNumber: true,
      createdAt: true,
      updatedAt: true,
      locationId: true,
      location: { select: { name: true } },
      notes: true,
      startTime: true,
      startingMileage: true,
      endingMileage: true,
      equipmentAreas: { select: { area: true } },
    },
  });

  const anchorId = parseWorkOrderHistoryAnchor(sp.olderThan);
  const historyAnchor = anchorId
    ? await prisma.workOrder.findFirst({
        where: { id: anchorId, createdByUserId: me.id },
        select: { id: true, createdAt: true },
      })
    : null;
  const workOrderPage = await prisma.workOrder.findMany({
    where: workOrderHistoryWhere(me.id, historyAnchor),
    orderBy: workOrderHistoryOrder,
    take: workOrderHistoryPageSize + 1,
    select: {
      id: true,
      status: true,
      workOrderNumber: true,
      createdAt: true,
      updatedAt: true,
      locationId: true,
      location: { select: { name: true } },
      startTime: true,
      endTime: true,
      startingMileage: true,
      endingMileage: true,
      notes: true,
      equipmentAreas: { select: { area: true } },
    },
  });

  const canViewRequests = allowAll || hasAnyPermission(perms, [VIEW_MAINTENANCE_REQUESTS, ADMIN_VIEW_MAINTENANCE_REQUESTS]);
  const canViewInventory = canViewMaintenanceInventory(perms);
  const requestFields = { id: true, title: true, location: { select: { name: true } }, createdAt: true, resolvedAt: true } as const;
  const [assignedJobs, finishedJobs] = canViewRequests
    ? await Promise.all([
        prisma.maintenanceRequest.findMany({
          where: technicianAssignedJobs(me.id, "OPEN"), select: requestFields,
          orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 20,
        }),
        prisma.maintenanceRequest.findMany({
          where: technicianAssignedJobs(me.id, "RESOLVED"), select: requestFields,
          orderBy: [{ resolvedAt: "desc" }, { id: "desc" }], take: 5,
        }),
      ])
    : [[], []];

  const workOrders = workOrderPage.slice(0, workOrderHistoryPageSize);
  const nextHistoryAnchor = workOrderPage.length > workOrderHistoryPageSize
    ? workOrders.at(-1)?.id
    : undefined;
  // Paging through history must not retarget the top-level Pictures shortcut.
  const latestOrderForPhotos = !inProgress && historyAnchor
    ? await prisma.workOrder.findFirst({
        where: { createdByUserId: me.id },
        orderBy: workOrderHistoryOrder,
        select: { id: true },
      })
    : null;

  const workOrderIds = Array.from(new Set([...(inProgress ? [inProgress.id] : []), ...workOrders.map((wo) => wo.id)]));
  const [equipmentCategories, checklistItems, checklistSelections] = await Promise.all([
    listWorkOrderEquipmentCategories(),
    listChecklistItems(),
    listChecklistSelectionsForWorkOrders(workOrderIds),
  ]);
  const checklistItemsByArea = groupChecklistItemsByArea(checklistItems, equipmentCategories);
  const checklistSelectionsByWorkOrder = groupChecklistSelectionsByWorkOrder(checklistSelections);

  const CONTENT_WIDTH = 1100;
  const BASE_FONT = 16;
  const LABEL_FONT = 14;
  const CONTROL_FONT = 16;
  const BUTTON_FONT = 16;
  const CONTROL_H = 46;
  const BUTTON_H = 50;

  const shell: CSSProperties = {
    padding: 22,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    fontSize: BASE_FONT,
  };

  const pageWidth: CSSProperties = {
    width: "100%",
    maxWidth: CONTENT_WIDTH,
  };

  const card: CSSProperties = {
    border: "1px solid var(--border)",
    borderRadius: 14,
    padding: 14,
    background: "var(--surface)",
    color: "var(--foreground)",
  };

  const label: CSSProperties = { display: "grid", gap: 6, fontSize: LABEL_FONT, opacity: 0.95, fontWeight: 800 };

  const input: CSSProperties = {
    height: CONTROL_H,
    boxSizing: "border-box",
    padding: "10px 12px",
    borderRadius: 12,
    border: "1px solid var(--input-border)",
    background: "var(--input-bg)",
    color: "var(--input-fg)",
    outline: "none",
    fontSize: CONTROL_FONT,
  };

  const textareaBase: CSSProperties = {
    ...input,
    height: "auto",
    minHeight: 96,
    lineHeight: 1.35,
  };

  const btn: CSSProperties = {
    height: BUTTON_H,
    padding: "0 18px",
    borderRadius: 12,
    border: "1px solid var(--border)",
    background: "var(--background)",
    color: "var(--foreground)",
    fontSize: BUTTON_FONT,
    fontWeight: 900,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    lineHeight: 1,
    whiteSpace: "nowrap",
  };

  const btnStartTime: CSSProperties = {
    ...btn,
    background: "var(--brand)",
    color: "var(--brand-contrast)",
    border: "1px solid var(--brand)",
  };

  const btnEndTime: CSSProperties = {
    ...btn,
    background: "var(--brand)",
    color: "var(--brand-contrast)",
    border: "1px solid var(--brand)",
  };

  const btnSaveEdit: CSSProperties = {
    ...btn,
    height: 46,
    background: "var(--surface-2)",
    border: "1px solid var(--brand)",
  };

  const btnPictures: CSSProperties = {
    ...btn,
    height: 44,
    background: "var(--surface-2)",
    border: "1px solid var(--border)",
    textDecoration: "none",
  };

  const photoTargetId = inProgress?.id ?? (historyAnchor ? latestOrderForPhotos?.id : workOrders[0]?.id) ?? null;
  const suggestedStartingMileage = validTechnicianCarryover(me.nextWorkOrderStartingMileage);
  const invalidLegacyCarryover = me.nextWorkOrderStartingMileage !== null && suggestedStartingMileage === null;
  const isFirstWorkOrderOfDay = suggestedStartingMileage === null;
  const primaryStoreName = allowedLocations.find((location) => location.source === "PRIMARY")?.name;
  const canStart = canCreate && allowedLocations.length > 0;
  const nextStep = inProgress
    ? canSubmitOwn ? "Resume Current Job" : "Current Job"
    : canStart ? isFirstWorkOrderOfDay ? "Start Day" : "Start Next Job" : "No Job in Progress";
  const endingMileage = inProgress ? workOrderCompletionMileage(inProgress, sp) : "";
  const recoveredEndingMileage = typeof endingMileage === "string" && endingMileage !== "";

  const gridWrap: CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
    gap: 12,
    marginTop: 10,
  };

  const gridItem: CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "10px 12px",
    border: "1px solid var(--border)",
    borderRadius: 12,
    fontSize: 15,
    fontWeight: 800,
    background: "var(--surface-2)",
  };

  const checkboxStyle: CSSProperties = {
    width: 18,
    height: 18,
  };

  async function startWorkOrderAction(formData: FormData) {
    "use server";

    const session = (await getServerSession(authOptions)) as SessionShape;
    await requireWorkOrdersCreate(session);

    const email = (session?.user?.email ?? "").toLowerCase().trim();
    const me = await findWorkOrdersMe(email);
    if (!me || !me.active) redirect("/login");

    const existing = await prisma.workOrder.findFirst({
      where: { createdByUserId: me.id, status: "DRAFT", endTime: null },
      select: { id: true },
      orderBy: { createdAt: "desc" },
    });
    if (existing) redirect(CANONICAL_RETURN);

    const locationId = String(formData.get("locationId") ?? "").trim();
    if (!locationId) redirect(`${CANONICAL_RETURN}?err=${encodeURIComponent("Choose the destination store before starting.")}`);

    const allowed = new Set<string>();
    if (me.locationId && me.location?.active && me.location.receiptEnabled) allowed.add(me.locationId);
    for (const ul of me.allowedLocations) {
      if (ul.location?.active && ul.location.receiptEnabled) allowed.add(ul.location.id);
    }
    if (!allowed.has(locationId)) throw new Error("You are not allowed to create a work order for that location.");

    const notes = String(formData.get("notes") ?? "");
    const startingMileage = technicianStartingMileage(formData.get("startingMileage"), me.nextWorkOrderStartingMileage);
    if (startingMileage === null) redirect(`${CANONICAL_RETURN}?err=${encodeURIComponent("Enter a valid starting odometer reading (whole miles).")}`);
    const areas = parseAreas(formData);
    const checklistItemIds = parseChecklistItemIds(formData);

    requireNotesWhenOtherAreaSelected(areas, notes);

    await prisma.$transaction(async (tx) => {
      const wo = await tx.workOrder.create({
        data: {
          locationId,
          status: "DRAFT",
          notes,
          startingMileage,
          startTime: new Date(),
          createdByUserId: me.id,
        },
        select: { id: true },
      });

      if (areas.length > 0) {
        await tx.workOrderEquipmentArea.createMany({
          data: areas.map((area) => ({ workOrderId: wo.id, area })),
        });
      }

      await syncWorkOrderChecklistSelections(tx as unknown as WorkOrderChecklistTx, {
        workOrderId: wo.id,
        areas,
        checklistItemIds,
      });

      await tx.workOrderPing.create({
        data: {
          workOrderId: wo.id,
          locationId,
          actorUserId: me.id,
          event: WorkOrderPingEvent.STARTED,
          note: "Work order started.",
        },
      });
    });

    revalidatePath("/work-orders");
    revalidatePath("/maintenance/work-orders");
    redirect(CANONICAL_RETURN);
  }

  async function endWorkOrderAction(formData: FormData) {
    "use server";

    await runCompleteWorkOrderAction(formData, { clearCarryover: false });
  }

  async function endDayAction(formData: FormData) {
    "use server";

    await runCompleteWorkOrderAction(formData, { clearCarryover: true });
  }

  async function changeActiveStoreAction(_previous: { message: string; error: boolean }, formData: FormData) {
    "use server";

    const session = (await getServerSession(authOptions)) as SessionShape;
    await requireWorkOrdersUpdateOwn(session);
    const actor = await findWorkOrdersMe((session?.user?.email ?? "").trim().toLowerCase());
    if (!actor?.active) redirect("/login");
    const allowed = new Set<string>();
    if (actor.location?.active && actor.location.receiptEnabled) allowed.add(actor.location.id);
    for (const entry of actor.allowedLocations) {
      if (entry.location?.active && entry.location.receiptEnabled) allowed.add(entry.location.id);
    }
    let changed: boolean;
    try {
      changed = await prisma.$transaction((tx) => changeTechnicianStore(tx, {
        id: String(formData.get("id") ?? ""), userId: actor.id,
        from: String(formData.get("fromLocationId") ?? ""), to: String(formData.get("locationId") ?? ""),
        allowed,
      }));
    } catch (error) {
      console.error("changeActiveStoreAction failed:", error);
      return { error: true, message: "The store change was not saved. Try again without leaving your job." };
    }
    if (!changed) return { error: true, message: "The store could not be changed. Choose an assigned store on your current work order and try again." };
    revalidatePath("/work-orders");
    revalidatePath("/maintenance/work-orders");
    revalidatePath("/admin/work-orders");
    return { error: false, message: "Store updated. Your work order is still active." };
  }

  async function updateWorkOrderFromListAction(formData: FormData) {
    "use server";

    const session = (await getServerSession(authOptions)) as SessionShape;
    await requireWorkOrdersUpdateOwn(session);

    const email = (session?.user?.email ?? "").toLowerCase().trim();
    const me = await prisma.user.findUnique({ where: { email }, select: { id: true, active: true } });
    if (!me || !me.active) redirect("/login");

    const id = String(formData.get("id") ?? "").trim();
    if (!id) throw new Error("Missing work order id");

    const locationId = String(formData.get("locationId") ?? "").trim();
    if (!locationId) throw new Error("Location is required.");

    const notes = String(formData.get("notes") ?? "");
    const startTime = parseOptionalDateTimeLocal(formData.get("startTime"));
    const endTime = parseOptionalDateTimeLocal(formData.get("endTime"));
    const startingMileage = parseOptionalInt(formData.get("startingMileage"));
    const endingMileage = parseOptionalInt(formData.get("endingMileage"));
    const areas = parseAreas(formData);
    const checklistItemIds = parseChecklistItemIds(formData);

    requireNotesWhenOtherAreaSelected(areas, notes);

    // Reload assignments at submit time. Keeping the work order's saved location
    // is allowed even if the technician is no longer assigned there.
    const currentAssignments = await findWorkOrdersMe(email);
    if (!currentAssignments?.active || currentAssignments.id !== me.id) redirect("/login");
    const allowedLocationIds = new Set<string>();
    if (currentAssignments.location?.active && currentAssignments.location.receiptEnabled) {
      allowedLocationIds.add(currentAssignments.location.id);
    }
    for (const entry of currentAssignments.allowedLocations) {
      if (entry.location?.active && entry.location.receiptEnabled) allowedLocationIds.add(entry.location.id);
    }

    await prisma.$transaction(async (tx) => {
      const wo = await tx.workOrder.findUnique({
        where: { id },
        select: { id: true, createdByUserId: true, status: true, endTime: true, locationId: true },
      });

      if (!wo || wo.createdByUserId !== me.id) throw new Error("Work order not found.");
      if (wo.status !== "DRAFT" && wo.status !== "SUBMITTED") {
        throw new Error("Only IN PROGRESS or PENDING work orders can be edited here.");
      }
      if (!canKeepOrAssignWorkOrderLocation(wo.locationId, locationId, allowedLocationIds)) {
        throw new Error("Invalid location selection.");
      }

      // Keep pending work orders complete.
      if (wo.status === "SUBMITTED") {
        if (!endTime) throw new Error("Pending work orders require End Time.");
        if (endingMileage === null) throw new Error("Pending work orders require Ending Mileage.");
      }

      await saveWorkOrderFormNotes(tx, id, formData, me.id);
      await tx.workOrder.update({
        where: { id },
        data: {
          locationId,
          startTime,
          endTime,
          startingMileage,
          endingMileage,
        },
      });

      await tx.workOrderEquipmentArea.deleteMany({ where: { workOrderId: id } });
      if (areas.length > 0) {
        await tx.workOrderEquipmentArea.createMany({
          data: areas.map((area) => ({ workOrderId: id, area })),
        });
      }

      await syncWorkOrderChecklistSelections(tx as unknown as WorkOrderChecklistTx, {
        workOrderId: id,
        areas,
        checklistItemIds,
      });

      await tx.workOrderPing.create({
        data: {
          workOrderId: id,
          locationId,
          actorUserId: me.id,
          event: WorkOrderPingEvent.EDITED,
          note: "Work order details edited.",
        },
      });
    });

    revalidatePath("/work-orders");
    revalidatePath("/maintenance/work-orders");
    redirect(historyAnchor ? workOrderHistoryHref(historyAnchor.id) : CANONICAL_RETURN);
  }

  const inProgressChecked = new Set<string>(inProgress?.equipmentAreas?.map((x) => String(x.area)) ?? []);

  return (
    <main className="maintenance-work-page">
      <style>{`
        .tech-heading { display: flex; justify-content: space-between; align-items: end; gap: 12px 18px; flex-wrap: wrap; padding: 12px clamp(12px, 2vw, 18px); border-bottom: 3px solid var(--sp-accent); border-radius: var(--sp-radius); background: var(--sp-navy); color: var(--sp-navy-text); }
        .tech-heading h1 { font-size: clamp(25px, 4vw, 34px); font-weight: 800; line-height: 1.1; letter-spacing: -.025em; margin: 3px 0 0; }
        .tech-eyebrow { font-size: .75rem; font-weight: 750; letter-spacing: .105em; text-transform: uppercase; color: var(--sp-on-navy-muted); margin: 0; }
        .tech-job-nav { display: flex; gap: 6px; flex-wrap: wrap; }
        .tech-job-nav a, .tech-store-switch > summary { min-height: 44px; display: inline-flex; gap: 7px; align-items: center; border: 1px solid var(--border); background: var(--surface); color: var(--foreground); padding: 8px 11px; border-radius: 8px; box-sizing: border-box; font-size: .9rem; font-weight: 700; text-decoration: none; }
        .tech-job-nav a:hover, .tech-store-switch > summary:hover { background: var(--surface-2); border-color: var(--brand); }
        .tech-job-nav small { color: var(--muted); font-size: .74rem; font-weight: 600; }
        .tech-store-switch > summary { cursor: pointer; }
        .tech-section { scroll-margin-top: 88px; }
        .tech-panel-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 7px 16px; }
        .tech-panel-heading > .tech-panel-copy { display: grid; gap: 4px; min-width: 0; }
        .tech-panel-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
        .tech-step-title { font-size: clamp(19px, 3vw, 24px); line-height: 1.16; margin: 0; font-weight: 800; letter-spacing: -.015em; }
        .tech-step-description, .tech-helper { margin: 0; line-height: 1.4; color: var(--muted); }
        .tech-step-description { font-size: .95rem; }
        .tech-next-step { margin: 0; color: var(--muted); font-size: .78rem; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; }
        .tech-next-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
        .tech-next-actions .tech-primary-button { white-space: normal; text-decoration: none; text-align: center; }
        #work-order-ending-mileage { scroll-margin-top: 112px; }
        .tech-ending-mileage-help { display: block; font-weight: 500; }
        .tech-helper { font-size: .85rem; }
        .tech-status { border: 1px solid var(--border); border-radius: 999px; padding: 4px 9px; background: var(--surface-2); color: var(--foreground); font-size: .78rem; font-weight: 700; }
        .tech-current-summary { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 160px),1fr)); gap: 8px; margin: 0; }
        .tech-current-summary > div { padding: 8px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2); min-width: 0; }
        .tech-current-summary dt { color: var(--muted); font-size: .82rem; font-weight: 650; }
        .tech-current-summary dd { margin: 3px 0 0; font-weight: 750; overflow-wrap: anywhere; }
        .tech-job-list { list-style: none; margin: 0; padding: 0; }
        .tech-job-list > li { padding-block: 9px; border-top: 1px solid var(--border); display: grid; gap: 2px; overflow-wrap: anywhere; }
        .tech-job-list strong { font-size: .94rem; }
        .tech-job-list span { font-size: .83rem; color: var(--muted); }
        .tech-job-column { min-width: 0; }
        .tech-job-column h3 { margin: 0 0 5px; line-height: 1.3; font-size: .9rem; font-weight: 750; }
        .tech-job-column p { border-top: 1px solid var(--border); padding-top: 8px; }
        .tech-primary-button { min-height: 48px !important; }
        .tech-optional-equipment { border-top: 1px solid var(--border); }
        .tech-optional-equipment > summary { cursor: pointer; min-height: 44px; box-sizing: border-box; padding: 11px 3px; color: var(--foreground); font-size: .89rem; font-weight: 750; }
        .tech-optional-equipment > div { padding: 4px 0 8px; }
        .tech-start-notes textarea { min-height: 62px !important; resize: vertical; }
        .tech-finish-heading { font-size: 1rem; font-weight: 750; margin: 0; }
        .maintenance-work-page .maintenance-work-shell { padding: clamp(10px, 2.3vw, 20px) !important; }
        .maintenance-work-page .maintenance-work-shell > :is(div, section) { min-width: 0; box-sizing: border-box; }
        .maintenance-work-page :is(.maintenance-work-fields, .tech-store-fields) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
        .maintenance-work-page .maintenance-work-fields input,
        .maintenance-work-page :is(.maintenance-work-fields, .tech-store-fields) select,
        .maintenance-work-page form textarea,
        .maintenance-work-page form label > select { max-width: 100%; min-width: 0; width: 100%; }
        .maintenance-work-page form button { max-width: 100%; min-height: 44px; white-space: normal !important; }
        .maintenance-work-page :is(button, a, input, select, textarea, summary):focus-visible { outline: 2px solid currentColor !important; outline-offset: 2px; }
        .maintenance-work-page .maintenance-work-history summary { min-height: 44px; padding: 11px; box-sizing: border-box; border: 1px solid var(--border); border-radius: 10px; }
        .maintenance-work-page .maintenance-work-history .maintenance-work-detail { min-height: 44px; }
        @media (max-width: 860px) {
          .maintenance-work-page .maintenance-work-history :is(table, tbody) { display: grid; }
          .maintenance-work-page .maintenance-work-history thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
          .maintenance-work-page .maintenance-work-history tbody { gap: 12px; }
          .maintenance-work-page .maintenance-work-history tbody tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-content: start; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
          .maintenance-work-page .maintenance-work-history tbody td { display: block; min-width: 0; padding: 10px 12px !important; width: auto !important; max-width: none !important; text-align: start !important; overflow-wrap: anywhere; border-bottom: 0 !important; }
          .maintenance-work-page .maintenance-work-history td[data-field]::before { display: block; font-size: 13px; font-weight: 800; margin-bottom: 4px; color: var(--muted); content: attr(data-field); }
          .maintenance-work-page .maintenance-work-history td:is([data-field="Time"],[data-field="Equipment"],[data-field="Actions"],[colspan]) { grid-column: 1 / -1; }
          .maintenance-work-page .maintenance-work-history td[data-field="Actions"] { border-top: 1px solid var(--border); }
          .maintenance-work-page .maintenance-work-history td[data-field="Actions"]::before { display: none; }
        }
        @media (max-width: 560px) {
          .maintenance-work-page :is(.maintenance-work-fields, .tech-store-fields) { grid-template-columns: minmax(0, 1fr); }
          .maintenance-work-page .maintenance-work-actions { display: grid !important; grid-template-columns: minmax(0, 1fr); width: 100%; }
          .maintenance-work-page .maintenance-work-actions button { width: 100% !important; }
        }
      `}</style>
      <div className="maintenance-work-shell" style={shell}>
        <div style={pageWidth}>
          <header className="tech-heading">
            <div>
              <p className="tech-eyebrow">Maintenance</p>
              <h1>Work Orders</h1>
            </div>
            <nav className="tech-job-nav" aria-label="Technician work shortcuts">
              <a href="#my-jobs">My Jobs</a>
              {canViewInventory ? <a href={maintenanceInventoryPath}>Current Inventory <small>(read only)</small></a> : null}
            </nav>
          </header>

          {!canCreate ? (
            <div style={{ marginTop: 10, fontSize: 13, opacity: 0.8 }}>
              You can view work orders, but you don’t have permission to start new ones.
            </div>
          ) : null}

          {!canSubmitOwn ? (
            <div style={{ marginTop: 6, fontSize: 13, opacity: 0.8 }}>
              You can view/create, but you don’t have permission to end/submit your work orders.
            </div>
          ) : null}

          {!canUpdateOwn ? (
            <div style={{ marginTop: 6, fontSize: 13, opacity: 0.8 }}>
              You don’t have permission to edit your work orders.
            </div>
          ) : null}

          {err ? (
            <div role="alert" style={{ marginTop: 10, padding: 10, border: "1px solid rgba(220,60,60,0.35)", borderRadius: 10 }}>
              {err}
            </div>
          ) : null}
        </div>

        {/* TOP CARD: Start OR End */}
        <section id="current-work-order" className="tech-section" aria-labelledby="tech-work-title" style={{ ...card, ...pageWidth, marginTop: 12, display: "grid", gap: 10 }}>
          <div className="tech-panel-heading">
            <div className="tech-panel-copy">
              {(inProgress ? canSubmitOwn : canStart) ? <p className="tech-next-step">Next step</p> : null}
              <h2 id="tech-work-title" className="tech-step-title">{nextStep}</h2>
              <p className="tech-step-description">{inProgress
                ? canSubmitOwn ? "Keep working below, then enter ending mileage when you’re ready to finish." : "Review the current job details below."
                : canStart ? isFirstWorkOrderOfDay ? "Choose your first store and enter the current odometer reading." : "Choose your next store. Your last ending mileage is carried over."
                : "You can still review your job history below."}</p>
            </div>
            {inProgress || photoTargetId ? (
              <div className="tech-panel-actions">
                {inProgress ? <span className="tech-status">In progress</span> : null}
                {photoTargetId ? (
                  <a href={`/maintenance/work-orders/${photoTargetId}`} style={btnPictures}>Add Pictures</a>
                ) : null}
              </div>
            ) : null}
          </div>

          {!inProgress ? (
            <>
              {!canCreate ? (
                <div style={{ fontSize: 14, opacity: 0.85 }}>You don’t have permission to start a work order.</div>
              ) : allowedLocations.length === 0 ? (
                <div style={{ fontSize: 14, opacity: 0.85 }}>
                  You don’t have any locations assigned yet. Ask an admin to assign your primary/optional locations.
                </div>
              ) : (
                <form action={startWorkOrderAction} style={{ display: "grid", gap: 10 }}>
                  <dl className="tech-current-summary">
                    <div><dt>Primary assigned store</dt><dd>{primaryStoreName ?? "None designated"}</dd></div>
                    {suggestedStartingMileage !== null ? (
                      <div><dt>Mileage carried from last job</dt><dd>{suggestedStartingMileage.toLocaleString("en-US")} mi</dd></div>
                    ) : null}
                  </dl>
                  <div className="maintenance-work-fields">
                    <label style={label}>
                      Destination Store (required)
                      <select name="locationId" defaultValue="" style={input} required>
                        <option value="" disabled>Choose a store…</option>
                        {allowedLocations.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                            {l.source === "PRIMARY" ? " (Primary)" : ""}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label style={label}>
                      Starting Mileage {isFirstWorkOrderOfDay ? "(required)" : "(from last job)"}
                      <input
                        name="startingMileage"
                        type="number"
                        min={0}
                        max={2147483647}
                        step={1}
                        inputMode="numeric"
                        required={isFirstWorkOrderOfDay}
                        readOnly={!isFirstWorkOrderOfDay}
                        defaultValue={suggestedStartingMileage ?? ""}
                        placeholder="e.g. 12345"
                        style={input}
                      />
                    </label>
                  </div>

                  {suggestedStartingMileage !== null ? (
                    <p className="tech-helper">Starting mileage is filled in from your last job.</p>
                  ) : invalidLegacyCarryover ? (
                    <p role="status">The previous mileage reading was invalid. Enter the current odometer reading to start.</p>
                  ) : null}

                  <label className="tech-start-notes" style={label}>
                    Notes (optional, required if Other is selected)
                    <textarea name="notes" placeholder="Anything to know before starting?" style={textareaBase} />
                  </label>

                  {equipmentCategories.length > 0 ? (
                    <details className="tech-optional-equipment">
                      <summary>Equipment areas (optional)</summary>
                      <div>
                        <WorkOrderEquipmentSelector
                          title="Equipment checklist"
                          areaOptions={equipmentCategories}
                          templatesByArea={checklistItemsByArea}
                          checkboxStyle={checkboxStyle}
                          gridWrapStyle={gridWrap}
                          areaLabelStyle={gridItem}
                          helperText="Select the equipment areas you expect to work on and, when available, check the detailed tasks under each area."
                        />
                      </div>
                    </details>
                  ) : null}

                  <button className="tech-primary-button" type="submit" style={{ ...btnStartTime, width: "min(100%, 340px)" }}>
                    {nextStep}
                  </button>
                </form>
              )}
            </>
          ) : (
            <>
              <dl className="tech-current-summary">
                <div><dt>Current store</dt><dd>{inProgress.location?.name ?? "—"}</dd></div>
                <div><dt>Started</dt><dd>{fmtLocal(inProgress.startTime)}</dd></div>
                <div><dt>Starting mileage</dt><dd>{inProgress.startingMileage === null ? "Not recorded" : `${inProgress.startingMileage.toLocaleString("en-US")} mi`}</dd></div>
              </dl>
              {canSubmitOwn ? (
                <div className="tech-next-actions">
                  <a className="tech-primary-button" href="#work-order-ending-mileage" style={btnEndTime}>Finish Current Job</a>
                </div>
              ) : null}

              {canUpdateOwn && allowedLocations.some((l) => l.id !== inProgress.locationId) ? (
                <TechnicianStoreSwitch action={changeActiveStoreAction} id={inProgress.id} locationId={inProgress.locationId}
                  locations={allowedLocations.filter((l) => l.id !== inProgress.locationId)}
                  labelStyle={label} inputStyle={input} buttonStyle={btnSaveEdit} />
              ) : null}

              {canSubmitOwn ? <h3 className="tech-finish-heading">Finish This Job</h3> : null}

              {!canSubmitOwn ? (
                <div style={{ fontSize: 14, opacity: 0.85 }}>You don’t have permission to end/submit your work orders.</div>
              ) : (
                <form action={endWorkOrderAction} style={{ display: "grid", gap: 12 }}>
                  <input type="hidden" name="id" value={inProgress.id} />

                  <div className="maintenance-work-fields">
                    <label style={label}>
                      Starting Mileage
                      <input type="number" value={inProgress.startingMileage ?? ""} readOnly style={{ ...input, opacity: 0.85 }} />
                    </label>

                    <label style={label}>
                      Ending Mileage (required)
                      <input
                        id="work-order-ending-mileage"
                        name="endingMileage"
                        aria-describedby={recoveredEndingMileage ? "work-order-ending-mileage-help" : undefined}
                        type="number"
                        min={0}
                        max={2147483647}
                        step={1}
                        inputMode="numeric"
                        key={`${inProgress.id}:${endingMileage}`}
                        defaultValue={endingMileage}
                        placeholder="e.g. 12555"
                        style={input}
                        required
                      />
                      {recoveredEndingMileage ? (
                        <span id="work-order-ending-mileage-help" className="tech-helper tech-ending-mileage-help">Restored from your last attempt. It saves when you finish the job.</span>
                      ) : null}
                    </label>
                  </div>

                  <label style={label}>
                    Notes (optional, required if Other is selected)
                    <WorkOrderNotes
                      userId={me.id}
                      workOrderId={inProgress.id}
                      initialNotes={inProgress.notes ?? ""}
                      updatedAt={inProgress.updatedAt.toISOString()}
                      mode="complete"
                      showStatusFirst
                      placeholder="What was done (optional)..."
                      style={{ ...textareaBase, minHeight: 110 }}
                    />
                  </label>

                  <WorkOrderEquipmentSelector
                    title="Equipment Areas (check what you worked on)"
                    areaOptions={equipmentCategories}
                    templatesByArea={checklistItemsByArea}
                    selectedAreas={inProgressChecked}
                    selectedChecklistItemIds={buildChecklistItemIdSet(checklistSelectionsByWorkOrder[inProgress.id] ?? [])}
                    checkboxStyle={checkboxStyle}
                    gridWrapStyle={gridWrap}
                    areaLabelStyle={gridItem}
                    helperText="Detailed checklist selections are saved with the work order only when the parent equipment area is checked."
                  />

                  <div className="maintenance-work-actions" style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                    <button className="tech-primary-button" type="submit" style={{ ...btnEndTime, width: "min(100%, 340px)" }}>
                      End Work Order
                    </button>

                    <button
                      type="submit"
                      className="tech-primary-button"
                      formAction={endDayAction}
                      style={{
                        ...btn,
                        width: 220,
                        background: "var(--warning-bg)",
                        border: "1px solid var(--accent)",
                      }}
                    >
                      End Day
                    </button>
                  </div>

                  <p className="tech-helper"><b>End Work Order</b> carries mileage to the next job. <b>End Day</b> resets it for tomorrow.</p>
                </form>
              )}
            </>
          )}
        </section>

        <section id="my-jobs" className="tech-section" aria-labelledby="tech-my-jobs-title" style={{ ...card, ...pageWidth, marginTop: 12, display: "grid", gap: 10 }}>
          <div className="tech-panel-heading">
            <div className="tech-panel-copy">
              <h2 id="tech-my-jobs-title" className="tech-step-title">My Jobs</h2>
              <p className="tech-step-description">{canViewRequests ? "Your assigned and recently completed requests." : "Find work orders you’ve already worked on."}</p>
            </div>
            <nav className="tech-job-nav" aria-label="Job records">
              <a href="#work-order-history">Work Order History</a>
              {canViewRequests ? <a href="/maintenance-requests">Maintenance Requests</a> : null}
            </nav>
          </div>
          {canViewRequests ? (
            <div className="maintenance-work-fields">
              <div className="tech-job-column">
                <h3>Assigned to Me</h3>
                {assignedJobs.length ? <ul className="tech-job-list">{assignedJobs.map((request) => (
                  <li key={request.id}><strong>{request.title}</strong><span>{request.location.name} · Opened {fmtLocal(request.createdAt)}</span></li>
                ))}</ul> : <p className="tech-helper">No open requests assigned to you.</p>}
              </div>
              <div className="tech-job-column">
                <h3>Recently Completed</h3>
                {finishedJobs.length ? <ul className="tech-job-list">{finishedJobs.map((request) => (
                  <li key={request.id}><strong>{request.title}</strong><span>{request.location.name} · Completed {fmtLocal(request.resolvedAt)}</span></li>
                ))}</ul> : <p className="tech-helper">No completed requests assigned to you yet.</p>}
              </div>
            </div>
          ) : null}
        </section>

        {/* LIST */}
        <div id="work-order-history" className="maintenance-work-history tech-section" style={{ ...card, ...pageWidth, marginTop: 12 }}>
          <h2 className="tech-step-title">My Work Order History</h2>
          <p className="tech-helper" style={{ marginTop: 4 }}>
            {historyAnchor ? "Older work orders" : "Newest work orders first"} · Times displayed in <b>{TZ}</b>.
          </p>

          <div style={{ overflowX: "auto", marginTop: 12 }}>
            <table aria-label="My work order records" role="table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 15 }}>
              <thead role="rowgroup">
                <tr role="row">
                  {["Created", "Status", "Location", "Start/End", "Mileage", "Areas", "Actions"].map((h) => (
                    <th
                      role="columnheader"
                      scope="col"
                      key={h}
                      style={{
                        textAlign: h === "Actions" ? "right" : "left",
                        padding: "10px 10px",
                        borderBottom: "1px solid rgba(128,128,128,0.25)",
                        fontSize: 13,
                        opacity: 0.9,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody role="rowgroup">
                {workOrders.map((wo) => {
                  const areasText = wo.equipmentAreas?.length
                    ? wo.equipmentAreas.map((a) => formatAreaLabelWithLegacy(a.area as EquipmentAreaDb)).join(", ")
                    : "—";
                  const checklistText = formatChecklistSelectionSummary(checklistSelectionsByWorkOrder[wo.id] ?? []);

                  const hasLegacy = wo.equipmentAreas?.some((a) => isLegacyArea(a.area as EquipmentAreaDb)) ?? false;

                  const isDraft = (wo.status as WorkOrderStatus) === "DRAFT";
                  const isSubmitted = (wo.status as WorkOrderStatus) === "SUBMITTED";
                  const isFinalized = (wo.status as WorkOrderStatus) === "FINALIZED";
                  const isOpenDraft = isDraft && wo.endTime === null;

                  const checked = new Set<string>((wo.equipmentAreas ?? []).map((x) => String(x.area)));

                  return (
                    <tr key={wo.id} role="row">
                      <td role="cell" data-field="Work order" style={{ padding: "12px 10px", borderBottom: "1px solid rgba(128,128,128,0.18)" }}>
                        <div style={{ fontWeight: 900 }}>{fmtLocal(wo.createdAt)}</div>
                        <div style={{ fontSize: 13, opacity: 0.85 }}>id: {wo.id}</div>
                        {wo.workOrderNumber ? <div style={{ fontSize: 13, opacity: 0.85 }}>WO#: {wo.workOrderNumber}</div> : null}
                      </td>

                      <td role="cell" data-field="Status" style={{ padding: "12px 10px", borderBottom: "1px solid rgba(128,128,128,0.18)" }}>
                        <span style={{ fontWeight: 900 }}>{statusLabel(wo.status as WorkOrderStatus)}</span>
                      </td>

                      <td role="cell" data-field="Location" style={{ padding: "12px 10px", borderBottom: "1px solid rgba(128,128,128,0.18)" }}>
                        {wo.location?.name ?? "—"}
                      </td>

                      <td role="cell" data-field="Time" style={{ padding: "12px 10px", borderBottom: "1px solid rgba(128,128,128,0.18)" }}>
                        {fmtLocal(wo.startTime)} → {fmtLocal(wo.endTime)}
                      </td>

                      <td role="cell" data-field="Mileage" style={{ padding: "12px 10px", borderBottom: "1px solid rgba(128,128,128,0.18)" }}>
                        <span style={{ fontWeight: 900 }}>{wo.startingMileage ?? "—"}</span> →{" "}
                        <span style={{ fontWeight: 900 }}>{wo.endingMileage ?? "—"}</span>
                      </td>

                      <td role="cell" data-field="Equipment" style={{ padding: "12px 10px", borderBottom: "1px solid rgba(128,128,128,0.18)", maxWidth: 560 }}>
                        {areasText}
                        {checklistText ? <div style={{ fontSize: 12, opacity: 0.82, marginTop: 4 }}>{checklistText}</div> : null}
                        {hasLegacy ? <div style={{ fontSize: 13, opacity: 0.85 }}>(contains legacy values)</div> : null}
                      </td>

                      <td role="cell" data-field="Actions"
                        style={{
                          padding: "12px 10px",
                          borderBottom: "1px solid rgba(128,128,128,0.18)",
                          textAlign: "right",
                          verticalAlign: "top",
                          width: 260,
                        }}
                      >
                        <div style={{ marginBottom: 8 }}>
                          <a className="maintenance-work-detail" href={`/maintenance/work-orders/${wo.id}`} style={{ ...btnPictures, padding: "0 12px", fontSize: 14 }}>
                            Details and pictures
                          </a>
                        </div>

                        {canUpdateOwn && (isOpenDraft || isSubmitted) ? (
                          <details style={{ marginLeft: "auto", textAlign: "left", display: "inline-block", width: "100%" }}>
                            <summary style={{ cursor: "pointer", fontWeight: 900, textAlign: "right" }}>Edit</summary>

                            <div style={{ marginTop: 10, display: "grid", gap: 10 }}>
                              <form action={updateWorkOrderFromListAction} style={{ display: "grid", gap: 10 }}>
                                <input type="hidden" name="id" value={wo.id} />

                                <label style={label}>
                                  Location
                                  <select name="locationId" defaultValue={wo.locationId} style={input}>
                                    {!seen.has(wo.locationId) ? (
                                      <option value={wo.locationId}>{wo.location?.name ?? "Saved location"} (keep current)</option>
                                    ) : null}
                                    {allowedLocations.map((l) => (
                                      <option key={`${wo.id}-loc-${l.id}`} value={l.id}>
                                        {l.name}
                                        {l.source === "PRIMARY" ? " (Primary)" : ""}
                                      </option>
                                    ))}
                                  </select>
                                </label>

                                <div className="maintenance-work-fields">
                                  <label style={label}>
                                    Start Time
                                    <input
                                      name="startTime"
                                      type="datetime-local"
                                      defaultValue={fmtForDatetimeLocal(wo.startTime)}
                                      style={input}
                                    />
                                  </label>

                                  <label style={label}>
                                    End Time {isSubmitted ? "(required)" : "(optional)"}
                                    <input
                                      name="endTime"
                                      type="datetime-local"
                                      defaultValue={fmtForDatetimeLocal(wo.endTime)}
                                      style={input}
                                      required={isSubmitted}
                                    />
                                  </label>
                                </div>

                                <div className="maintenance-work-fields">
                                <label style={label}>
                                  Starting Mileage (optional)
                                  <input
                                    name="startingMileage"
                                    type="number"
                                    defaultValue={wo.startingMileage ?? ""}
                                    style={input}
                                    placeholder="e.g. 12345"
                                  />
                                </label>

                                  <label style={label}>
                                    Ending Mileage {isSubmitted ? "(required)" : "(optional)"}
                                    <input
                                      name="endingMileage"
                                      type="number"
                                      defaultValue={wo.endingMileage ?? ""}
                                      style={input}
                                      required={isSubmitted}
                                    />
                                  </label>
                                </div>

                                <label style={label}>
                                  Notes (optional, required if Other is selected)
                                  <WorkOrderNotes userId={me.id} workOrderId={wo.id} initialNotes={wo.notes ?? ""}
                                    updatedAt={wo.updatedAt.toISOString()}
                                    style={{ ...textareaBase, minHeight: 90 }} />
                                </label>

                                <WorkOrderEquipmentSelector
                                  title="Equipment Areas"
                                  areaOptions={equipmentCategories}
                                  templatesByArea={checklistItemsByArea}
                                  selectedAreas={checked}
                                  selectedChecklistItemIds={buildChecklistItemIdSet(checklistSelectionsByWorkOrder[wo.id] ?? [])}
                                  checkboxStyle={checkboxStyle}
                                  gridWrapStyle={gridWrap}
                                  areaLabelStyle={gridItem}
                                />

                                <button type="submit" style={{ ...btnSaveEdit, width: 240 }}>
                                  Save Changes
                                </button>

                                <div style={{ fontSize: 12, opacity: 0.75 }}>
                                  You can edit all fields for <b>IN PROGRESS</b> and <b>PENDING</b> work orders.
                                  ARCHIVED work orders stay locked.
                                </div>
                              </form>
                            </div>
                          </details>
                        ) : null}

                        {isFinalized ? <div style={{ fontSize: 12, opacity: 0.7, textAlign: "right" }}>Archived</div> : null}

                        {!isOpenDraft && !isSubmitted && !isFinalized ? (
                          <div style={{ fontSize: 12, opacity: 0.7, textAlign: "right" }}>—</div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}

                {workOrders.length === 0 ? (
                  <tr role="row">
                    <td role="cell" colSpan={7} style={{ padding: 14, opacity: 0.85 }}>
                      {historyAnchor ? "There are no older work orders." : "No work orders yet."}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          {historyAnchor || nextHistoryAnchor ? (
            <nav aria-label="Work order history pages" style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
              {historyAnchor ? <a style={{ ...btn, textDecoration: "none" }} href={workOrderHistoryHref()}>Newest work orders</a> : null}
              {nextHistoryAnchor ? <a style={{ ...btn, textDecoration: "none" }} href={workOrderHistoryHref(nextHistoryAnchor)}>Older work orders</a> : null}
            </nav>
          ) : null}

          <div style={{ marginTop: 12, fontSize: 14, opacity: 0.85 }}>
            You can edit your own IN PROGRESS and PENDING work orders from this list, including location, times,
            mileage, notes, and equipment areas. ARCHIVED work orders are locked.
          </div>
        </div>
      </div>
    </main>
  );
}
