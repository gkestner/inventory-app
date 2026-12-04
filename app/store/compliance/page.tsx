import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import RoleHome from "@/app/components/RoleHome";
import { authOptions } from "@/app/lib/auth";
import { loadUserPermissions } from "@/app/lib/permissions";
import { getStoreComplianceActions } from "@/app/lib/role-workspaces";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function StoreCompliancePage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  const actions = getStoreComplianceActions(await loadUserPermissions(session));
  if (actions.length === 0) redirect("/store");

  return <RoleHome variant="store" title="Store Compliance" intro="Open the available compliance tools. Assignments and access are managed in each tool." actions={actions} backHref="/store" />;
}
