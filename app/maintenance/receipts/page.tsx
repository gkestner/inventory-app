import styles from "../history-responsive.module.css";
import type { CSSProperties } from "react";
import Link from "next/link";
import { randomUUID } from "crypto";
import { del, put } from "@vercel/blob";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { Permission } from "@prisma/client";

import { authOptions } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { parseHiddenFromDropdowns } from "@/app/lib/user-preferences";
import { getCompatDb } from "@/app/lib/workflow-foundations";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import { CREATE_RECEIPTS, VIEW_RECEIPTS } from "@/app/lib/permission-constants";
import {
  WORK_ORDER_EQUIPMENT_AREAS,
  type WorkOrderEquipmentArea,
  formatWorkOrderEquipmentAreaLabel,
  parseWorkOrderEquipmentAreas,
} from "@/app/lib/work-order-equipment";
import BulkHistoricalReceiptUploader from "./BulkHistoricalReceiptUploader";
import ReceiptDropzone from "./ReceiptDropzone";
import ReceiptRowFileUploader from "./ReceiptRowFileUploader";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type SessionShape = {
  user?: {
    email?: string | null;
  } | null;
} | null;

type RequiredEquipmentArea = WorkOrderEquipmentArea;

const EQUIPMENT_AREAS: readonly RequiredEquipmentArea[] = WORK_ORDER_EQUIPMENT_AREAS;

const BILLED_BACK_VENDORS = [
  "United Refrigeration",
  "Baker Distributing",
  "Builders Mart",
  "Johnson Hilliard",
  "Johnstone Supply",
  "Kendall Electric",
  "MAuk & Adams Glass",
  "Hobart",
  "Southern Refrigeration",
  "Sherwin Williams",
  "Trane US",
  "TN Valley Aluminum",
  "Virginia Electric Supply",
  "Williams Electric",
] as const;

type BilledBackVendor = (typeof BILLED_BACK_VENDORS)[number];

function locationNeedsBilledBackVendor(locationNumber: string | null | undefined, locationName: string | null | undefined): boolean {
  const num = String(locationNumber ?? "").trim();
  if (num === "100") return true;

  const name = String(locationName ?? "").toLowerCase();
  return name.includes("billed back");
}

type ReceiptRow = {
  id: string;
  receiptDate: Date;
  amountCents: number;
  billedBackVendor: string | null;
  notes: string | null;
  createdAt: Date;
  location: { name: string };
  createdByUser: { name: string | null; email: string };
  areas: { area: string }[];
  files: { id: string; fileName: string; url: string; createdAt: Date }[];
};

type ReceiptSearchParams = Record<string, string | string[] | undefined>;

type ReceiptSortBy = "entryDate" | "receiptDate" | "user" | "location" | "amount" | "vendor";

function getBlobReadWriteToken(): string {
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim() || process.env.Inventory_READ_WRITE_TOKEN?.trim() || "";
  if (!token) throw new Error("Blob is not configured. Set BLOB_READ_WRITE_TOKEN or Inventory_READ_WRITE_TOKEN.");
  return token;
}

function requireSession(session: SessionShape) {
  if (!session) redirect("/login");
  if (!session.user?.email) redirect("/login");
}

function parseYmdDateAsUtcNoon(raw: FormDataEntryValue | null): Date {
  const s = typeof raw === "string" ? raw.trim() : "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) throw new Error("Valid date is required.");

  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) {
    throw new Error("Valid date is required.");
  }

  return new Date(Date.UTC(y, mo - 1, d, 12, 0, 0));
}

function tryParseYmdDateAsUtcNoon(raw: string): Date | null {
  const s = raw.trim();
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) return null;
  return new Date(Date.UTC(y, mo - 1, d, 12, 0, 0));
}

function parseAmountToCents(raw: FormDataEntryValue | null): number {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) throw new Error("Amount is required.");
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error("Amount must be a valid number.");
  if (n === 0) throw new Error("Amount cannot be zero.");
  return Math.round(n * 100);
}

function splitAmountAcrossLocations(totalCents: number, count: number): number[] {
  if (!Number.isInteger(count) || count <= 0) throw new Error("At least one location is required.");

  const sign = totalCents < 0 ? -1 : 1;
  const absTotal = Math.abs(totalCents);
  const base = Math.floor(absTotal / count);
  const remainder = absTotal % count;

  return Array.from({ length: count }, (_, index) => (base + (index < remainder ? 1 : 0)) * sign);
}

function parseAreas(formData: FormData): RequiredEquipmentArea[] {
  return parseWorkOrderEquipmentAreas(formData);
}

function cleanSegment(v: string): string {
  const s = v.trim();
  if (!s) return "file";
  return s.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/-+/g, "-").slice(0, 120) || "file";
}

function formatAreaLabel(area: string): string {
  return formatWorkOrderEquipmentAreaLabel(area);
}

function moneyFromCents(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

function fmtDate(d: Date | null): string {
  if (!d) return "-";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function fmtDateTime(d: Date | null): string {
  if (!d) return "-";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

export default async function MaintenanceReceiptPage({
  searchParams,
}: {
  searchParams?: Promise<ReceiptSearchParams>;
}) {
  const session = (await getServerSession(authOptions)) as SessionShape;
  requireSession(session);

  const sp = (await searchParams) ?? {};
  const q = String(sp.q ?? "").trim();
  const fromDate = String(sp.from ?? "").trim();
  const toDate = String(sp.to ?? "").trim();
  const selectedLocationFilter = String(sp.locationId ?? "").trim();
  const selectedUserFilter = String(sp.userId ?? "").trim();
  const requestedSortBy = String(sp.sortBy ?? "entryDate").trim();
  const selectedSortBy: ReceiptSortBy =
    requestedSortBy === "receiptDate" ||
    requestedSortBy === "user" ||
    requestedSortBy === "location" ||
    requestedSortBy === "amount" ||
    requestedSortBy === "vendor"
      ? requestedSortBy
      : "entryDate";
  const selectedSortDir: "asc" | "desc" = String(sp.sortDir ?? "desc").trim().toLowerCase() === "asc" ? "asc" : "desc";

  const perms = await loadUserPermissions(session);
  const canViewReceipts = perms.allowAll || hasAnyPermission(perms, [VIEW_RECEIPTS, CREATE_RECEIPTS]);
  const canCreateReceipts = perms.allowAll || hasAnyPermission(perms, [CREATE_RECEIPTS]);

  if (!canViewReceipts) {
    redirect("/maintenance");
  }

  const email = String(session?.user?.email ?? "").trim().toLowerCase();
  const [me, allActiveLocationsForReceipts] = await Promise.all([
    prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        active: true,
        locationId: true,
        location: { select: { id: true, name: true, active: true, receiptEnabled: true, locationNumber: true } },
        allowedLocations: {
          orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }, { location: { name: "asc" } }],
          select: {
            locationId: true,
            isPrimary: true,
            location: { select: { id: true, name: true, active: true, receiptEnabled: true, locationNumber: true } },
          },
        },
      },
    }),
    perms.allowAll
      ? prisma.location.findMany({
          where: { active: true },
          orderBy: { name: "asc" },
          select: { id: true, name: true, locationNumber: true },
        })
      : Promise.resolve([]),
  ]);

  if (!me || !me.active) redirect("/login");

  const allowedLocations: Array<{ id: string; name: string; source: "PRIMARY" | "OPTIONAL"; locationNumber: string | null }> = [];
  const seen = new Set<string>();

  if (perms.allowAll) {
    for (const location of allActiveLocationsForReceipts) {
      if (seen.has(location.id)) continue;
      seen.add(location.id);
      allowedLocations.push({
        id: location.id,
        name: location.name,
        source: "PRIMARY",
        locationNumber: location.locationNumber ?? null,
      });
    }
  } else {
    if (me.location && me.location.active) {
      seen.add(me.location.id);
      allowedLocations.push({
        id: me.location.id,
        name: me.location.name,
        source: "PRIMARY",
        locationNumber: me.location.locationNumber ?? null,
      });
    }
    for (const ul of me.allowedLocations) {
      if (!ul.location) continue;
      if (!ul.location.active) continue;
      if (seen.has(ul.location.id)) continue;
      seen.add(ul.location.id);
      allowedLocations.push({
        id: ul.location.id,
        name: ul.location.name,
        source: ul.isPrimary ? "PRIMARY" : "OPTIONAL",
        locationNumber: ul.location.locationNumber ?? null,
      });
    }
  }

  const allowedLocationIds = allowedLocations.map((l) => l.id);
  const canCreateOnAnyLocation = canCreateReceipts && allowedLocationIds.length > 0;

  const usersForReceipts = (await prisma.user.findMany({
    where: {
      active: true,
      OR: [
        { locationId: { in: allowedLocationIds } },
        { allowedLocations: { some: { locationId: { in: allowedLocationIds } } } },
      ],
    },
    orderBy: [{ name: "asc" }, { email: "asc" }],
    select: {
      id: true,
      name: true,
      email: true,
      locationId: true,
      location: { select: { id: true, name: true, active: true, receiptEnabled: true } },
      allowedLocations: {
        select: {
          locationId: true,
          location: { select: { id: true, name: true, active: true, receiptEnabled: true } },
        },
      },
      uiPreferences: true,
    },
  })).filter((u) => !parseHiddenFromDropdowns(u.uiPreferences).includes("receipts"));

  const availableLocationsForBulk = allowedLocations.map((location) => ({
    id: location.id,
    name: location.name,
  }));

  const db = getCompatDb() as any;
  const rowsWhere: any = {
    locationId: {
      in: allowedLocationIds,
      ...(selectedLocationFilter ? { equals: selectedLocationFilter } : {}),
    },
    createdByUser: { active: true },
  };
  if (selectedUserFilter) {
    rowsWhere.createdByUserId = selectedUserFilter;
  }
  const fromDateParsed = tryParseYmdDateAsUtcNoon(fromDate);
  const toDateParsed = tryParseYmdDateAsUtcNoon(toDate);
  if (fromDateParsed) {
    rowsWhere.receiptDate = {
      ...(rowsWhere.receiptDate || {}),
      gte: fromDateParsed,
    };
  }
  if (toDateParsed) {
    rowsWhere.receiptDate = {
      ...(rowsWhere.receiptDate || {}),
      lte: toDateParsed,
    };
  }
  if (q) {
    rowsWhere.OR = [
      { notes: { contains: q, mode: "insensitive" } },
      { files: { some: { fileName: { contains: q, mode: "insensitive" } } } },
      { createdByUser: { name: { contains: q, mode: "insensitive" } } },
      { createdByUser: { email: { contains: q, mode: "insensitive" } } },
      { location: { name: { contains: q, mode: "insensitive" } } },
    ];
  }

  const rowsOrderBy: any[] = (() => {
    switch (selectedSortBy) {
      case "receiptDate":
        return [{ receiptDate: selectedSortDir }, { createdAt: "desc" }];
      case "user":
        return [{ createdByUser: { name: selectedSortDir } }, { createdByUser: { email: selectedSortDir } }, { createdAt: "desc" }];
      case "location":
        return [{ location: { name: selectedSortDir } }, { createdAt: "desc" }];
      case "amount":
        return [{ amountCents: selectedSortDir }, { createdAt: "desc" }];
      case "vendor":
        return [{ billedBackVendor: selectedSortDir }, { createdAt: "desc" }];
      case "entryDate":
      default:
        return [{ createdAt: selectedSortDir }, { receiptDate: "desc" }];
    }
  })();

  const rows: ReceiptRow[] = db.receiptEntry?.findMany
    ? await db.receiptEntry.findMany({
        where: rowsWhere,
        orderBy: rowsOrderBy,
        take: 300,
        select: {
          id: true,
          receiptDate: true,
          amountCents: true,
          billedBackVendor: true,
          notes: true,
          createdAt: true,
          location: { select: { name: true } },
          createdByUser: { select: { name: true, email: true } },
          areas: { select: { area: true }, orderBy: { area: "asc" } },
          files: { select: { id: true, fileName: true, url: true, createdAt: true }, orderBy: { createdAt: "desc" } },
        },
      })
    : [];

  const todayNy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const currentFilterParams = new URLSearchParams();
  if (q) currentFilterParams.set("q", q);
  if (fromDate) currentFilterParams.set("from", fromDate);
  if (toDate) currentFilterParams.set("to", toDate);
  if (selectedLocationFilter) currentFilterParams.set("locationId", selectedLocationFilter);
  if (selectedUserFilter) currentFilterParams.set("userId", selectedUserFilter);
  if (selectedSortBy !== "entryDate") currentFilterParams.set("sortBy", selectedSortBy);
  if (selectedSortDir !== "desc") currentFilterParams.set("sortDir", selectedSortDir);
  const currentFilterQuery = currentFilterParams.toString();

  async function createReceiptAction(formData: FormData) {
    "use server";

    const session = (await getServerSession(authOptions)) as SessionShape;
    requireSession(session);

    const perms = await loadUserPermissions(session);
    const canCreateReceipts = perms.allowAll || hasAnyPermission(perms, [CREATE_RECEIPTS]);
    if (!canCreateReceipts) {
      throw new Error("You do not have permission to create receipt entries.");
    }

    const email = String(session?.user?.email ?? "").trim().toLowerCase();
    const me = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        active: true,
        locationId: true,
        location: { select: { id: true, active: true, receiptEnabled: true } },
        allowedLocations: {
          select: { locationId: true, location: { select: { active: true, receiptEnabled: true } } },
          orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }],
        },
      },
    });

    if (!me || !me.active) redirect("/login");

    const receiptDate = parseYmdDateAsUtcNoon(formData.get("receiptDate"));
    const amountCents = parseAmountToCents(formData.get("amount"));

    const locationIdsRaw = formData.getAll("locationIds");
    const selectedLocationIds = locationIdsRaw
      .filter((v): v is string => typeof v === "string")
      .map((v) => v.trim())
      .filter(Boolean);
    if (selectedLocationIds.length === 0) throw new Error("Please select at least one location.");

    const createdByUserIdRaw = formData.get("createdByUserId");
    const createdByUserId = typeof createdByUserIdRaw === "string" ? createdByUserIdRaw.trim() : "";
    if (!createdByUserId) throw new Error("User is required.");

    const allowed = new Set<string>();
    if (perms.allowAll) {
      const activeLocations = await prisma.location.findMany({
        where: { active: true },
        select: { id: true },
      });
      for (const location of activeLocations) allowed.add(location.id);
    } else {
      if (me.locationId && me.location?.active) allowed.add(me.locationId);
      for (const a of me.allowedLocations) {
        if (a.location?.active) allowed.add(a.locationId);
      }
    }
    for (const locId of selectedLocationIds) {
      if (!allowed.has(locId)) throw new Error("Invalid location selection.");
    }

    const selectedLocations = await prisma.location.findMany({
      where: { id: { in: selectedLocationIds }, active: true },
      select: { id: true, name: true, locationNumber: true },
    });
    if (selectedLocations.length !== selectedLocationIds.length) {
      throw new Error("One or more selected locations are inactive or not found.");
    }

    const selectedUser = await prisma.user.findUnique({
      where: { id: createdByUserId },
      select: {
        id: true,
        active: true,
        locationId: true,
        allowedLocations: { select: { locationId: true } },
      },
    });
    if (!selectedUser || !selectedUser.active) throw new Error("Selected user is not active.");

    const billedBackVendorRaw = String(formData.get("billedBackVendor") ?? "").trim();
    const billedBackVendor = BILLED_BACK_VENDORS.includes(billedBackVendorRaw as BilledBackVendor)
      ? (billedBackVendorRaw as BilledBackVendor)
      : null;

    const areas = parseAreas(formData);
    if (areas.length === 0) throw new Error("Please select at least one user area.");

    const fileCandidates = formData
      .getAll("receiptFiles")
      .filter((v): v is File => v instanceof File && v.size > 0);

    const maxBytes = 25 * 1024 * 1024;
    for (const file of fileCandidates) {
      if (file.size > maxBytes) {
        throw new Error(`File ${file.name} exceeds max size (25MB).`);
      }
    }

    const notesRaw = formData.get("notes");
    const notes = typeof notesRaw === "string" ? notesRaw.trim() : "";

    const db = getCompatDb() as any;
    if (!db.receiptEntry?.create) {
      throw new Error("Receipt tables are not available. Run latest migrations.");
    }

    const splitAmounts = splitAmountAcrossLocations(amountCents, selectedLocations.length);

    const createdEntries = await db.$transaction(async (tx: any) => {
      const entries: { id: string }[] = [];
      for (const [index, loc] of selectedLocations.entries()) {
        const needsBilledBackVendor = locationNeedsBilledBackVendor(loc.locationNumber, loc.name);
        const entry = await tx.receiptEntry.create({
          data: {
            receiptDate,
            locationId: loc.id,
            amountCents: splitAmounts[index] ?? 0,
            billedBackVendor: needsBilledBackVendor ? billedBackVendor : null,
            notes: notes || null,
            createdByUserId,
          },
          select: { id: true },
        });
        await tx.receiptEntryArea.createMany({
          data: areas.map((area) => ({ receiptEntryId: entry.id, area })),
        });
        entries.push(entry);
      }
      return entries;
    });

    if (fileCandidates.length > 0 && db.receiptFile?.create) {
      const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim() || process.env.Inventory_READ_WRITE_TOKEN?.trim() || "";

      if (blobToken) {
        const basePath = (process.env.GCS_BASE_PATH?.trim() || "receipt-files/")
          .replace(/^\/+/, "")
          .replace(/\/+$/, "");

        for (const file of fileCandidates) {
          const bytes = Buffer.from(await file.arrayBuffer());
          for (const entry of createdEntries) {
            try {
              const safeName = cleanSegment(file.name || "receipt-file");
              const requestedPath = `${basePath}/${entry.id}/${Date.now()}-${randomUUID()}-${safeName}`;
              const blob = await put(requestedPath, bytes, {
                access: "public",
                contentType: file.type || "application/octet-stream",
                addRandomSuffix: false,
                token: blobToken,
              });
              const storageKey = blob.pathname || requestedPath;
              const url = blob.url;
              await db.receiptFile.create({
                data: {
                  receiptEntryId: entry.id,
                  uploadedByUserId: me.id,
                  fileName: file.name || "receipt-file",
                  contentType: file.type || null,
                  byteSize: file.size,
                  storageKey,
                  url,
                },
              });
            } catch (err) {
              console.error("Receipt file upload failed", {
                receiptEntryId: entry.id,
                fileName: file.name,
                error: err,
              });
            }
          }
        }
      }
    }

    revalidatePath("/maintenance/receipts");
    revalidatePath("/maintenance");
    redirect("/maintenance/receipts");
  }

  async function deleteReceiptAction(formData: FormData) {
    "use server";

    const session = (await getServerSession(authOptions)) as SessionShape;
    requireSession(session);

    const receiptEntryId = String(formData.get("receiptEntryId") ?? "").trim();
    if (!receiptEntryId) throw new Error("Receipt entry id is required.");

    const perms = await loadUserPermissions(session);
    const canDeleteReceipts = perms.allowAll || hasAnyPermission(perms, [CREATE_RECEIPTS]);
    if (!canDeleteReceipts) {
      throw new Error("You do not have permission to delete receipt entries.");
    }

    const email = String(session?.user?.email ?? "").trim().toLowerCase();
    const me = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        active: true,
        locationId: true,
        allowedLocations: { select: { locationId: true } },
      },
    });
    if (!me || !me.active) redirect("/login");

    const db = getCompatDb() as any;
    if (!db.receiptEntry?.findUnique || !db.receiptEntry?.delete) {
      throw new Error("Receipt tables are not available. Run latest migrations.");
    }

    const receipt = await db.receiptEntry.findUnique({
      where: { id: receiptEntryId },
      select: {
        id: true,
        locationId: true,
        files: { select: { storageKey: true } },
      },
    });
    if (!receipt) throw new Error("Receipt entry not found.");

    if (!perms.allowAll) {
      const allowed = new Set<string>();
      if (me.locationId) allowed.add(me.locationId);
      for (const ul of me.allowedLocations) allowed.add(ul.locationId);
      if (!allowed.has(receipt.locationId)) {
        throw new Error("You are not allowed to delete receipt entries for this location.");
      }
    }

    await db.$transaction(async (tx: any) => {
      if (tx.receiptFile?.deleteMany) {
        await tx.receiptFile.deleteMany({ where: { receiptEntryId } });
      }
      if (tx.receiptEntryArea?.deleteMany) {
        await tx.receiptEntryArea.deleteMany({ where: { receiptEntryId } });
      }
      await tx.receiptEntry.delete({ where: { id: receiptEntryId } });
    });

    const storageKeys = (receipt.files ?? [])
      .map((f: { storageKey?: string | null }) => String(f.storageKey ?? "").trim())
      .filter(Boolean);
    if (storageKeys.length > 0) {
      const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim() || process.env.Inventory_READ_WRITE_TOKEN?.trim() || "";
      if (blobToken) {
        await Promise.allSettled(storageKeys.map((key: string) => del(key, { token: blobToken })));
      }
    }

    revalidatePath("/maintenance/receipts");
    revalidatePath("/maintenance");
    redirect(`/maintenance/receipts${currentFilterQuery ? `?${currentFilterQuery}` : ""}`);
  }

  const border = "1px solid var(--border)";

  const card: CSSProperties = {
    border,
    borderRadius: 14,
    background: "var(--surface)",
    boxShadow: "var(--shadow)",
    padding: 14,
    display: "grid",
    gap: 10,
  };

  const input: CSSProperties = {
    border,
    borderRadius: 10,
    padding: "10px 12px",
    background: "var(--background)",
    color: "var(--foreground)",
    width: "100%",
    minWidth: 0,
    boxSizing: "border-box",
  };

  const btn: CSSProperties = {
    border,
    borderRadius: 10,
    padding: "10px 14px",
    background: "var(--surface-2)",
    color: "var(--foreground)",
    fontWeight: 800,
    cursor: "pointer",
  };

  const checkboxStyle: CSSProperties = {
    width: 16,
    height: 16,
    accentColor: "var(--brand)",
  };

  return (
    <main className={styles.page} style={{ padding: "clamp(12px, 2.5vw, 24px)", maxWidth: 1200, margin: "0 auto", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14 }}>
      <section style={card}>
        <h1 className="sp-route-title">Receipt Data Entry</h1>
        <p style={{ margin: 0, color: "var(--muted)", lineHeight: 1.5 }}>
          Log receipts with date, store location, assigned user, amount, user areas, and optional notes.
        </p>
      </section>

      <section style={card}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900 }}>New Receipt</h2>

        <form action={createReceiptAction} style={{ display: "grid", gap: 12 }}>
          <div className="receipt-form-grid" style={{ display: "grid", gap: 12 }}>
            <label style={{ display: "grid", gap: 6, fontWeight: 800, minWidth: 0 }}>
              Date
              <input type="date" name="receiptDate" defaultValue={todayNy} required style={input} disabled={!canCreateOnAnyLocation} />
            </label>

            <label style={{ display: "grid", gap: 6, fontWeight: 800, minWidth: 0 }}>
              User
              <select name="createdByUserId" defaultValue={me.id} required style={input} disabled={!canCreateOnAnyLocation}>
                <option value="">Select user</option>
                {usersForReceipts.map((u) => (
                  <option key={u.id} value={u.id}>
                    {(u.name?.trim() || "(No Name)") + " (" + u.email + ")"}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: "grid", gap: 6, fontWeight: 800, minWidth: 0 }}>
              Amount
              <input type="number" name="amount" step="0.01" placeholder="0.00" required style={input} disabled={!canCreateOnAnyLocation} />
            </label>
          </div>

          <div style={{ display: "grid", gap: 6 }}>
            <div style={{ fontWeight: 800 }}>
              Location <span style={{ fontWeight: 400, fontSize: 12 }}>(select all that apply)</span>
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                gap: 8,
              }}
            >
              {allowedLocations.map((l) => (
                <label
                  key={l.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    border,
                    borderRadius: 10,
                    padding: "10px 12px",
                    background: "var(--background)",
                    fontWeight: 700,
                    minWidth: 0,
                  }}
                >
                  <input
                    type="checkbox"
                    name="locationIds"
                    value={l.id}
                    data-location-number={l.locationNumber ?? ""}
                    data-location-name={l.name}
                    className="receipt-location-cb"
                    style={checkboxStyle}
                    disabled={!canCreateOnAnyLocation}
                  />
                  <span style={{ overflowWrap: "anywhere" }}>
                    {l.name}
                    {l.source === "PRIMARY" ? " (Primary)" : ""}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: -4 }}>
            Active assigned locations appear here, including receipt-only locations.
          </div>

          <div
            id="receipt-billed-back-vendor-wrap"
            style={{
              display: "none",
              gap: 6,
              fontWeight: 800,
            }}
          >
            <label style={{ display: "grid", gap: 6, fontWeight: 800, maxWidth: 480 }}>
              Billed-Back Vendor (Location 100)
              <select id="receipt-billed-back-vendor" name="billedBackVendor" defaultValue="" style={input}>
                <option value="">Select vendor</option>
                {BILLED_BACK_VENDORS.map((vendor) => (
                  <option key={vendor} value={vendor}>
                    {vendor}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <script
            dangerouslySetInnerHTML={{
              __html: `(() => {
  const vendorWrap = document.getElementById("receipt-billed-back-vendor-wrap");
  const vendorSelect = document.getElementById("receipt-billed-back-vendor");
  const checkboxes = document.querySelectorAll('input.receipt-location-cb');
  if (!vendorWrap || !vendorSelect || !checkboxes.length) return;

  const syncVendorVisibility = () => {
    let show = false;
    checkboxes.forEach(function(cb) {
      if (!cb.checked) return;
      const locationNumber = (cb.dataset.locationNumber || "").trim();
      const locationName = (cb.dataset.locationName || "").toLowerCase();
      if (locationNumber === "100" || locationName.includes("billed back")) show = true;
    });
    vendorWrap.style.display = show ? "grid" : "none";
    vendorSelect.required = show;
    if (!show) vendorSelect.value = "";
  };

  syncVendorVisibility();
  checkboxes.forEach(function(cb) { cb.addEventListener("change", syncVendorVisibility); });
})();`,
            }}
          />

          <div style={{ display: "grid", gap: 8 }}>
            <div style={{ fontWeight: 900 }}>User Areas</div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 210px), 1fr))",
                gap: 8,
              }}
            >
              {EQUIPMENT_AREAS.map((area) => (
                <label
                  key={area}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    border,
                    borderRadius: 10,
                    padding: "8px 10px",
                    background: "var(--background)",
                    fontWeight: 700,
                  }}
                >
                  <input type="checkbox" name="areas" value={area} style={checkboxStyle} disabled={!canCreateOnAnyLocation} />
                  {formatAreaLabel(area)}
                </label>
              ))}
            </div>
          </div>

          <label style={{ display: "grid", gap: 6, fontWeight: 800 }}>
            Notes (optional)
            <textarea name="notes" rows={4} placeholder="Add any notes about this receipt" style={input} disabled={!canCreateOnAnyLocation} />
          </label>

          <ReceiptDropzone disabled={!canCreateOnAnyLocation} />

          <div>
            <button type="submit" style={btn} disabled={!canCreateOnAnyLocation}>
              Save Receipt Entry
            </button>
            {!canCreateReceipts ? (
              <div style={{ marginTop: 8, fontSize: 12, opacity: 0.8 }}>
                You have view-only access. Ask an admin to grant <b>Create Receipts</b> in the permission tree.
              </div>
            ) : !canCreateOnAnyLocation ? (
              <div style={{ marginTop: 8, fontSize: 12, opacity: 0.8 }}>
                No active locations are currently assigned to you. Ask admin to assign or reactivate locations.
              </div>
            ) : null}
          </div>
        </form>

      </section>

      <section style={card}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900 }}>Bulk Historical Receipt Import</h2>
        <p style={{ margin: "8px 0 0 0", color: "var(--muted)", lineHeight: 1.5, fontSize: 14 }}>
          Import multiple historical receipts from before you started using this system. Each file will create a separate receipt entry with the date and amount you specify.
        </p>

        <div style={{ marginTop: 12 }}>
          <BulkHistoricalReceiptUploader 
            userId={me.id} 
            allowedUsers={usersForReceipts}
            availableLocations={availableLocationsForBulk}
          />
        </div>
      </section>

      <section style={card}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900 }}>Receipt Entries</h2>

        <form method="get" style={{ display: "grid", gap: 10 }}>
          <div
            className={styles.filterGrid}
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 170px), 1fr))",
              gap: 8,
              alignItems: "end",
            }}
          >
            <label style={{ display: "grid", gap: 6, fontWeight: 700 }}>
              Search
              <input
                name="q"
                defaultValue={q}
                placeholder="File name, user, location, or notes"
                style={input}
              />
            </label>
            <label style={{ display: "grid", gap: 6, fontWeight: 700 }}>
              From
              <input type="date" name="from" defaultValue={fromDate} style={input} />
            </label>
            <label style={{ display: "grid", gap: 6, fontWeight: 700 }}>
              To
              <input type="date" name="to" defaultValue={toDate} style={input} />
            </label>
            <label style={{ display: "grid", gap: 6, fontWeight: 700 }}>
              Location
              <select name="locationId" defaultValue={selectedLocationFilter} style={input}>
                <option value="">All locations</option>
                {allowedLocations.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: "grid", gap: 6, fontWeight: 700 }}>
              User
              <select name="userId" defaultValue={selectedUserFilter} style={input}>
                <option value="">All users</option>
                {usersForReceipts.map((user) => (
                  <option key={user.id} value={user.id}>
                    {(user.name?.trim() || "(No Name)") + " (" + user.email + ")"}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: "grid", gap: 6, fontWeight: 700 }}>
              Sort By
              <select name="sortBy" defaultValue={selectedSortBy} style={input}>
                <option value="entryDate">Entry Date</option>
                <option value="receiptDate">Receipt Date</option>
                <option value="user">User</option>
                <option value="location">Location</option>
                <option value="amount">Amount</option>
                <option value="vendor">Billed-Back Vendor</option>
              </select>
            </label>
            <label style={{ display: "grid", gap: 6, fontWeight: 700 }}>
              Direction
              <select name="sortDir" defaultValue={selectedSortDir} style={input}>
                <option value="desc">Descending</option>
                <option value="asc">Ascending</option>
              </select>
            </label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="submit" style={btn}>Apply</button>
              <Link href="/maintenance/receipts" style={{ ...btn, textDecoration: "none", display: "inline-flex", alignItems: "center" }}>
                Clear
              </Link>
            </div>
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            Showing up to 300 entries. Use filters to pull older receipts and their uploaded documents quickly.
          </div>
        </form>

        <div className={styles.resultRegion} role="region" aria-label="Receipt entries results" tabIndex={0} style={{ border, borderRadius: 12 }}>
          <table role="table" className={styles.historyTable} style={{ width: "100%", borderCollapse: "collapse", minWidth: 860 }}>
            <thead role="rowgroup">
              <tr role="row">
                {["Date", "Location", "User", "Billed-Back Vendor", "Amount", "Areas", "Notes", "Files", "Created", "Actions"].map((h) => (
                  <th role="columnheader" scope="col"
                    key={h}
                    style={{
                      textAlign: "left",
                      padding: 8,
                      borderBottom: border,
                      fontSize: 12,
                      opacity: 0.9,
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {rows.map((r) => (
                <tr role="row" key={r.id}>
                  <td role="cell" style={{ padding: 8, borderBottom: border, whiteSpace: "nowrap" }}>
                    <span className={styles.fieldName} aria-hidden="true">Date</span>
                    <div className={styles.cellValue}>{fmtDate(r.receiptDate)}</div>
                  </td>
                  <td role="cell" style={{ padding: 8, borderBottom: border }}>
                    <span className={styles.fieldName} aria-hidden="true">Location</span>
                    <div className={styles.cellValue}>{r.location?.name ?? "-"}</div>
                  </td>
                  <td role="cell" style={{ padding: 8, borderBottom: border, minWidth: 220 }}>
                    <span className={styles.fieldName} aria-hidden="true">User</span>
                    <div className={styles.cellValue}>{(r.createdByUser?.name?.trim() || "(No Name)") + " (" + (r.createdByUser?.email || "-") + ")"}</div>
                  </td>
                  <td role="cell" style={{ padding: 8, borderBottom: border, minWidth: 220 }}>
                    <span className={styles.fieldName} aria-hidden="true">Billed-back vendor</span>
                    <div className={styles.cellValue}>{r.billedBackVendor || "-"}</div>
                  </td>
                  <td role="cell" style={{ padding: 8, borderBottom: border, whiteSpace: "nowrap", fontWeight: 800 }}>
                    <span className={styles.fieldName} aria-hidden="true">Amount</span>
                    <div className={styles.cellValue}>{moneyFromCents(r.amountCents)}</div>
                  </td>
                  <td role="cell" style={{ padding: 8, borderBottom: border, minWidth: 220 }}>
                    <span className={styles.fieldName} aria-hidden="true">Areas</span>
                    <div className={styles.cellValue}>{r.areas.length > 0 ? r.areas.map((a) => formatAreaLabel(a.area)).join(", ") : "-"}</div>
                  </td>
                  <td role="cell" style={{ padding: 8, borderBottom: border, minWidth: 240 }}>
                    <span className={styles.fieldName} aria-hidden="true">Notes</span>
                    <div className={styles.cellValue}>{r.notes?.trim() || "-"}</div>
                  </td>
                  <td role="cell" style={{ padding: 8, borderBottom: border, minWidth: 200 }}>
                    <span className={styles.fieldName} aria-hidden="true">Files</span>
                    <div className={styles.cellValue}>{r.files.length > 0 ? (
                      <div style={{ display: "grid", gap: 6 }}>
                        {r.files.map((f) => (
                          <div key={f.id} style={{ fontSize: 12 }}>
                            <a
                              href={f.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={styles.attachment}
                              style={{ color: "var(--brand)", textDecoration: "underline" }}
                            >
                              {f.fileName}
                            </a>
                          </div>
                        ))}
                        <ReceiptRowFileUploader receiptEntryId={r.id} />
                      </div>
                    ) : (
                      <div style={{ display: "grid", gap: 6 }}>
                        <div style={{ fontSize: 12, opacity: 0.8 }}>No upload yet</div>
                        <ReceiptRowFileUploader receiptEntryId={r.id} />
                      </div>
                    )}</div>
                  </td>
                  <td role="cell" style={{ padding: 8, borderBottom: border, whiteSpace: "nowrap" }}>
                    <span className={styles.fieldName} aria-hidden="true">Created</span>
                    <div className={styles.cellValue}>{fmtDateTime(r.createdAt)}</div>
                  </td>
                  <td role="cell" style={{ padding: 8, borderBottom: border, whiteSpace: "nowrap" }}>
                    <span className={styles.fieldName} aria-hidden="true">Actions</span>
                    <div className={styles.cellValue}><div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <a
                        href={`/maintenance/receipts/${r.id}`}
                        data-receipt-action
                        style={{
                          ...btn,
                          textDecoration: "none",
                          padding: "6px 10px",
                          display: "inline-flex",
                          alignItems: "center",
                        }}
                      >
                        View Entry
                      </a>
                      {r.files[0] ? (
                        <a
                          href={r.files[0].url}
                          data-receipt-action
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            ...btn,
                            textDecoration: "none",
                            padding: "6px 10px",
                            display: "inline-flex",
                            alignItems: "center",
                          }}
                        >
                          View Upload
                        </a>
                      ) : null}
                      <form action={deleteReceiptAction}>
                        <input type="hidden" name="receiptEntryId" value={r.id} />
                        <button
                          type="submit"
                          style={{
                            ...btn,
                            background: "transparent",
                            borderColor: "rgba(220, 38, 38, 0.45)",
                            color: "#ef4444",
                            padding: "6px 10px",
                          }}
                        >
                          Delete
                        </button>
                      </form>
                    </div></div>
                  </td>
                </tr>
              ))}

              {rows.length === 0 ? (
                <tr role="row">
                  <td role="cell" colSpan={10} style={{ padding: 10, opacity: 0.75 }}>
                    No receipt entries yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
