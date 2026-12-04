import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import RoleHome from "@/app/components/RoleHome";
import { authOptions } from "@/app/lib/auth";
import { loadUserPermissions } from "@/app/lib/permissions";
import { getOfficeActions } from "@/app/lib/role-workspaces";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function OfficeHomePage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  const actions = getOfficeActions(await loadUserPermissions(session));
  if (actions.length === 0) redirect("/dashboard");

  return <RoleHome variant="office" title="Office Workspace" intro="Review shortages, track incoming stock, and find supplier information." actions={actions} />;
}
