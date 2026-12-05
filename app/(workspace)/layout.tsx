import { MobileNav, Sidebar } from "@/components/Sidebar";
import { ShareSync } from "@/components/ShareSync";

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <ShareSync />
      <Sidebar />
      <div className="min-w-0 flex-1">
        <MobileNav />
        {children}
      </div>
    </div>
  );
}
