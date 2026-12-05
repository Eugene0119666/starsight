import { AdminUsersClient } from "@/components/AdminUsersClient";
import { requirePageAdmin } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  await requirePageAdmin("/admin/users");
  return <AdminUsersClient />;
}
