import styles from "../office-records.module.css";
import type { CSSProperties } from "react";
import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { Permission, Prisma, Role } from "@prisma/client";

import { authOptions } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { hasAnyPermission, loadUserPermissions } from "@/app/lib/permissions";
import ChecklistItemEditor from "./ChecklistItemEditor";
import {
  buildWorkOrderEquipmentCategoryKey,
  formatWorkOrderEquipmentAreaLabel,
  groupChecklistItemsByArea,
  isWorkOrderEquipmentArea,
  listChecklistItems,
  listWorkOrderEquipmentCategories,
  type EquipmentAreaChecklistItemRow,
  type WorkOrderEquipmentCategoryRow,
  type WorkOrderEquipmentArea,
} from "@/app/lib/work-order-equipment";

export const dynamic = "force-dynamic";

type SessionShape = {
  user?: {
    email?: string | null;
    role?: Role | null;
  } | null;
} | null;

type SearchParams = {
  ok?: string;
  err?: string;
};

type ChecklistItemDelegate = {
  create: (args: unknown) => Promise<unknown>;
  update: (args: unknown) => Promise<unknown>;
  delete: (args: unknown) => Promise<unknown>;
};

type CategoryDelegate = {
  create: (args: unknown) => Promise<unknown>;
};

const db = prisma as unknown as {
  workOrderEquipmentCategory: CategoryDelegate;
  equipmentAreaChecklistItem: ChecklistItemDelegate;
};

async function requireChecklistAdmin(session: SessionShape) {
  if (!session) redirect("/login");
  if (session.user?.role === Role.ADMIN) return;

  const perms = await loadUserPermissions(session);
  if (perms.allowAll) return;

  const allowed = hasAnyPermission(perms, [Permission.ADMIN_VIEW_WORK_ORDERS, Permission.ADMIN_EDIT_WORK_ORDERS]);
  if (!allowed) redirect("/");
}

function toArea(raw: FormDataEntryValue | null): WorkOrderEquipmentArea {
  const value = String(raw ?? "").trim();
  if (!isWorkOrderEquipmentArea(value)) {
    throw new Error("Invalid equipment area.");
  }
  return value as WorkOrderEquipmentArea;
}

function normalizeLabel(raw: FormDataEntryValue | null): string {
  const label = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!label) throw new Error("Checklist label is required.");
  return label;
}

function buildRedirect(ok?: string, err?: string): never {
  const params = new URLSearchParams();
  if (ok) params.set("ok", ok);
  if (err) params.set("err", err);
  const qs = params.toString();
  redirect(qs ? `/admin/work-orders/checklists?${qs}` : "/admin/work-orders/checklists");
}

function isRedirectLikeError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const digest = (error as { digest?: unknown }).digest;
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT");
}

export default async function AdminWorkOrderChecklistsPage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const session = (await getServerSession(authOptions)) as SessionShape;
  await requireChecklistAdmin(session);

  async function createCategoryAction(formData: FormData) {
    "use server";

    const session = (await getServerSession(authOptions)) as SessionShape;
    await requireChecklistAdmin(session);

    try {
      const label = normalizeLabel(formData.get("categoryLabel"));
      const key = buildWorkOrderEquipmentCategoryKey(label);

      await db.workOrderEquipmentCategory.create({
        data: {
          key,
          label,
          sortOrder: 0,
          active: true,
        },
      } as unknown);

      revalidatePath("/admin/work-orders/checklists");
      revalidatePath("/maintenance/work-orders");
      revalidatePath("/maintenance/work-orders/[id]");
      revalidatePath("/admin/work-orders/[id]");
      buildRedirect("Main category added.");
    } catch (error) {
      if (isRedirectLikeError(error)) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        buildRedirect(undefined, "That main category already exists.");
      }
      const message = error instanceof Error ? error.message : "Failed to add main category.";
      buildRedirect(undefined, message);
    }
  }

  async function createChecklistItemAction(formData: FormData) {
    "use server";

    const session = (await getServerSession(authOptions)) as SessionShape;
    await requireChecklistAdmin(session);

    try {
      const area = toArea(formData.get("area"));
      const label = normalizeLabel(formData.get("label"));

      await db.equipmentAreaChecklistItem.create({
        data: {
          area,
          label,
          sortOrder: 0,
          active: true,
        },
      } as unknown);

      revalidatePath("/admin/work-orders/checklists");
      revalidatePath("/maintenance/work-orders");
      revalidatePath("/maintenance/work-orders/[id]");
      revalidatePath("/admin/work-orders/[id]");
      buildRedirect("Checklist item added.");
    } catch (error) {
      if (isRedirectLikeError(error)) throw error;
      const message = error instanceof Error ? error.message : "Failed to add checklist item.";
      buildRedirect(undefined, message);
    }
  }

  async function updateChecklistItemAction(formData: FormData) {
    "use server";

    const session = (await getServerSession(authOptions)) as SessionShape;
    await requireChecklistAdmin(session);

    try {
      const id = String(formData.get("id") ?? "").trim();
      if (!id) throw new Error("Missing checklist item id.");

      const area = toArea(formData.get("area"));
      const label = normalizeLabel(formData.get("label"));
      const active = String(formData.get("active") ?? "").trim() === "on";

      await db.equipmentAreaChecklistItem.update({
        where: { id },
        data: {
          area,
          label,
          active,
        },
      } as unknown);

      revalidatePath("/admin/work-orders/checklists");
      revalidatePath("/maintenance/work-orders");
      revalidatePath("/maintenance/work-orders/[id]");
      revalidatePath("/admin/work-orders/[id]");
      buildRedirect("Checklist item saved.");
    } catch (error) {
      if (isRedirectLikeError(error)) throw error;
      const message = error instanceof Error ? error.message : "Failed to save checklist item.";
      buildRedirect(undefined, message);
    }
  }

  async function deleteChecklistItemAction(formData: FormData) {
    "use server";

    const session = (await getServerSession(authOptions)) as SessionShape;
    await requireChecklistAdmin(session);

    try {
      const id = String(formData.get("id") ?? "").trim();
      if (!id) throw new Error("Missing checklist item id.");

      await db.equipmentAreaChecklistItem.delete({ where: { id } } as unknown);

      revalidatePath("/admin/work-orders/checklists");
      revalidatePath("/maintenance/work-orders");
      revalidatePath("/maintenance/work-orders/[id]");
      revalidatePath("/admin/work-orders/[id]");
      buildRedirect("Checklist item deleted.");
    } catch (error) {
      if (isRedirectLikeError(error)) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
        buildRedirect(undefined, "Delete blocked: this checklist item is already used on saved work orders. Turn off Active to hide it from future work orders.");
      }

      const message = error instanceof Error ? error.message : "Failed to delete checklist item.";
      buildRedirect(undefined, message);
    }
  }

  const sp = (await searchParams) ?? {};
  const ok = String(sp.ok ?? "").trim();
  const err = String(sp.err ?? "").trim();

  const [categories, items] = await Promise.all([
    listWorkOrderEquipmentCategories({ includeInactive: true }),
    listChecklistItems({ includeInactive: true }),
  ]);
  const itemsByArea = groupChecklistItemsByArea(items, categories);

  const shell: CSSProperties = { padding: 20, display: "grid", gap: 14 };
  const card: CSSProperties = {
    border: "1px solid rgba(128,128,128,0.25)",
    borderRadius: 14,
    padding: 14,
    background: "var(--background)",
    color: "var(--foreground)",
  };
  const label: CSSProperties = { display: "grid", gap: 6, fontSize: 13, fontWeight: 800 };
  const input: CSSProperties = {
    padding: "10px 12px",
    borderRadius: 12,
    border: "1px solid rgba(128,128,128,0.25)",
    background: "var(--background)",
    color: "var(--foreground)",
    outline: "none",
  };
  const btn: CSSProperties = {
    padding: "10px 14px",
    borderRadius: 12,
    border: "1px solid rgba(128,128,128,0.25)",
    background: "var(--background)",
    color: "var(--foreground)",
    fontWeight: 900,
    cursor: "pointer",
    textDecoration: "none",
  };
  const deleteBtn: CSSProperties = {
    ...btn,
    border: "1px solid rgba(220,60,60,0.35)",
    background: "rgba(220,60,60,0.12)",
  };
  const areaGrid: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 360px), 1fr))", gap: 14 };
  const createRowGrid: CSSProperties = { display: "grid", gridTemplateColumns: "1.9fr auto", gap: 10, alignItems: "end" };

  return (
    <main className={styles.screen} style={shell}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <h1 className="sp-route-title" style={{ margin: 0, fontSize: 28, fontWeight: 900 }}>Work Order Checklists</h1>
        <Link href="/admin/work-orders" style={btn}>Back to Work Orders</Link>
      </div>

      <section style={card}>
        <div style={{ fontSize: 14, opacity: 0.88 }}>
          Create and maintain the detailed checklist items shown under each work-order equipment area. Technicians can select multiple checklist items per area, and items are shown alphabetically.
        </div>
        <div style={{ marginTop: 8, fontSize: 13, opacity: 0.74 }}>
          Delete permanently removes unused checklist items. If an item is already saved on a work order, use <b>Active</b> to hide it from future work orders instead.
        </div>
        <div style={{ marginTop: 8, fontSize: 13, opacity: 0.74 }}>
          Edit the item name and tab out to save automatically. Active changes save immediately.
        </div>
        {ok ? <div style={{ marginTop: 10, padding: 10, border: "1px solid rgba(0,160,90,0.35)", borderRadius: 10 }}>{ok}</div> : null}
        {err ? <div style={{ marginTop: 10, padding: 10, border: "1px solid rgba(220,60,60,0.35)", borderRadius: 10 }}>{err}</div> : null}
      </section>

      <section style={card}>
        <form action={createCategoryAction} style={{ display: "grid", gap: 10 }}>
          <div style={{ fontSize: 16, fontWeight: 900 }}>New Main Category</div>
          <div className={styles.stack} style={createRowGrid}>
            <label style={label}>
              Category Name
              <input name="categoryLabel" placeholder="Example: Ice Machine" style={input} required />
            </label>
            <button type="submit" style={btn}>Add Category</button>
          </div>
        </form>
      </section>

      <section style={areaGrid}>
        {categories.map((category: WorkOrderEquipmentCategoryRow) => {
          const rows = itemsByArea[category.key] ?? [];
          return (
            <section key={category.key} style={card}>
              <h2 style={{ marginTop: 0, marginBottom: 12, fontSize: 18, fontWeight: 900 }}>
                {category.label || formatWorkOrderEquipmentAreaLabel(category.key)}
                {!category.active ? <span style={{ marginLeft: 8, fontSize: 12, opacity: 0.7 }}>(inactive)</span> : null}
              </h2>

              <form action={createChecklistItemAction} style={{ display: "grid", gap: 10, marginBottom: 14 }}>
                <input type="hidden" name="area" value={category.key} />
                <div className={styles.stack} style={createRowGrid}>
                  <label style={label}>
                    New Checklist Item
                    <input name="label" placeholder="Example: Check trap lid seal" style={input} required />
                  </label>
                  <button type="submit" style={btn}>Add</button>
                </div>
              </form>

              <div style={{ display: "grid", gap: 10 }}>
                {rows.length > 0 ? (
                  <div style={{ fontSize: 12, fontWeight: 900, opacity: 0.72, textTransform: "uppercase", letterSpacing: 0.3 }}>
                    Checklist Items
                  </div>
                ) : null}
                {rows.map((row: EquipmentAreaChecklistItemRow) => (
                  <ChecklistItemEditor
                    key={row.id}
                    id={row.id}
                    area={category.key}
                    defaultLabel={row.label}
                    defaultActive={row.active}
                    updateAction={updateChecklistItemAction}
                    deleteAction={deleteChecklistItemAction}
                    inputStyle={input}
                    deleteButtonStyle={deleteBtn}
                  />
                ))}
                {rows.length === 0 ? <div style={{ fontSize: 13, opacity: 0.78 }}>No checklist items for this area yet.</div> : null}
              </div>
            </section>
          );
        })}
      </section>
    </main>
  );
}
