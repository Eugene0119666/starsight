import { AdminHi3dClient } from "@/components/AdminHi3dClient";
import { requirePageAdmin } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";

export default async function AdminHi3dPage() {
  await requirePageAdmin("/admin/hi3d");
  return <AdminHi3dClient />;
}
