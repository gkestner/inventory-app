import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import RoleHome from "@/app/components/RoleHome";
import { authOptions } from "@/app/lib/auth";
import { loadUserPermissions } from "@/app/lib/permissions";
import { getStoreActions } from "@/app/lib/role-workspaces";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function StoreHomePage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  const actions = getStoreActions(await loadUserPermissions(session));
  if (actions.length === 0) redirect("/dashboard");

  return <RoleHome variant="store" title="Store Workspace" intro="Get help with repairs, follow your requests, and open assigned compliance tools." actions={actions} />;
}
