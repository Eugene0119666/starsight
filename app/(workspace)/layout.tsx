import { redirect } from "next/navigation";
import { AuthProvider } from "@/components/AuthProvider";
import { LegacyImportBanner } from "@/components/LegacyImportBanner";
import { ShareSync } from "@/components/ShareSync";
import { MobileNav, Sidebar } from "@/components/Sidebar";
import { requirePageUser } from "@/lib/auth/guards";
import { getStudioName } from "@/lib/auth/profile";
import { getCreditSummary } from "@/lib/credits/server";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requirePageUser();
  // Admins run the platform from the admin console; they have no planner workspace.
  if (user.role === "admin") redirect("/admin/users");
  // A new planner names their studio once, right after their first sign-in.
  const studio = await getStudioName(user.id);
  if (!studio) redirect("/welcome");
  const credits = await getCreditSummary(user.id);

  return (
    <AuthProvider user={user} initialCredits={credits} studio={studio}>
      <div className="flex min-h-screen">
        <ShareSync />
        <Sidebar />
        <div className="min-w-0 flex-1">
          <MobileNav />
          <LegacyImportBanner />
          {children}
        </div>
      </div>
    </AuthProvider>
  );
}
