import { redirect } from "next/navigation";

/** The Hi3D connection is admin-only on this build and lives on /admin/hi3d; older links land there. */
export default function Hi3dRedirectPage() {
  redirect("/admin/hi3d");
}
