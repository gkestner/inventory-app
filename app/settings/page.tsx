import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import Link from "next/link";

import { authOptions } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { DEFAULT_USER_PREFERENCES, normalizeUserPreferences } from "@/app/lib/user-preferences";
import SettingsPanel from "@/app/settings/SettingsPanel";

export const dynamic = "force-dynamic";

export default async function AccountSettingsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  const email = session.user?.email?.trim().toLowerCase() || "";
  const user = email
    ? await prisma.user.findUnique({ where: { email }, select: { uiPreferences: true } })
    : null;

  const initialPreferences = normalizeUserPreferences(user?.uiPreferences ?? DEFAULT_USER_PREFERENCES);

  return (
    <main style={{ padding: 16 }}>
      <div style={{ maxWidth: 860, margin: "0 auto", display: "grid", gap: 16 }}>
        <header style={{ border: "1px solid var(--border)", borderRadius: 16, padding: "clamp(14px, 2.5vw, 22px)", background: "var(--surface)" }}>
          <h1 className="sp-route-title" style={{ margin: 0, fontSize: "clamp(24px, 3vw, 32px)", fontWeight: 900 }}>Account Settings</h1>
          <p style={{ margin: "6px 0 0", color: "var(--muted)", fontSize: 16 }}>Choose how the app looks and how it prints for your account.</p>
          <Link href="/" style={{ display: "inline-flex", alignItems: "center", minHeight: 48, textDecoration: "underline" }}>
            Back to home
          </Link>
        </header>
        <SettingsPanel initialPreferences={initialPreferences} />
      </div>
    </main>
  );
}
