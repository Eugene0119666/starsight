import type { Metadata } from "next";
import { AdminHi3dClient } from "@/components/AdminHi3dClient";
import { requirePageAdmin } from "@/lib/auth/guards";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Admin · Hi3D Integration" };

export default async function AdminHi3dPage() {
  await requirePageAdmin("/admin/hi3d");
  return <AdminHi3dClient />;
}
