import type { Metadata } from "next";
import { AdminUsersClient } from "@/components/AdminUsersClient";
import { requirePageAdmin } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Admin · Users & credits" };

export default async function AdminUsersPage() {
  await requirePageAdmin("/admin/users");
  return <AdminUsersClient />;
}
