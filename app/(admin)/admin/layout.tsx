import { AuthProvider } from "@/components/AuthProvider";
import { MobileNav, Sidebar } from "@/components/Sidebar";
import { requirePageAdmin } from "@/lib/auth/guards";
import { getCreditSummary } from "@/lib/credits/server";

export const dynamic = "force-dynamic";

/**
 * Admin console: users and their credits, and the Hi3D connection. No events, customers or example venue;
 * the planner workspace is not loaded for admins.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requirePageAdmin();
  const credits = await getCreditSummary(user.id);

  return (
    <AuthProvider user={user} initialCredits={credits} loadWorkspace={false}>
      <div className="flex min-h-screen">
        <Sidebar admin />
        <div className="min-w-0 flex-1">
          <MobileNav admin />
          {children}
        </div>
      </div>
    </AuthProvider>
  );
}
