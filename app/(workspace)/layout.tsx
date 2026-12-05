import { AuthProvider } from "@/components/AuthProvider";
import { LegacyImportBanner } from "@/components/LegacyImportBanner";
import { ShareSync } from "@/components/ShareSync";
import { MobileNav, Sidebar } from "@/components/Sidebar";
import { requirePageUser } from "@/lib/auth/guards";
import { getCreditSummary } from "@/lib/credits/server";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requirePageUser();
  const credits = await getCreditSummary(user.id);

  return (
    <AuthProvider user={user} initialCredits={credits}>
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
