import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Sparkles } from "lucide-react";
import { StudioNameForm } from "@/components/StudioNameForm";
import { requirePageUser } from "@/lib/auth/guards";
import { STUDIO_NAME_MAX, getStudioName } from "@/lib/auth/profile";
import { safeNextPath } from "@/lib/server/origin";
import { BRAND } from "@/lib/styles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your studio" };

/** Shown once after a planner's first sign-in (and later from the sidebar to rename the studio). */
export default async function WelcomePage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { user } = await requirePageUser("/welcome");
  if (user.role === "admin") redirect("/admin/users");
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const current = await getStudioName(user.id);

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-5 py-12">
      <div className="w-full max-w-md">
        <div className="flex items-center justify-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sage text-canvas">
            <Sparkles className="h-5 w-5" strokeWidth={1.8} />
          </span>
          <span className="text-2xl font-bold tracking-tight text-ink">
            {BRAND}
            <span className="text-sage">.</span>
          </span>
        </div>
        <section className="card mt-6 p-7">
          <div className="text-[11px] font-semibold tracking-[0.16em] text-forest">{current ? "YOUR STUDIO" : "ONE LAST STEP"}</div>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight">{current ? "Change your studio name" : "What is your studio called?"}</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            Clients see this name on the event pages you share and in the messages you send them.
          </p>
          <StudioNameForm initial={current ?? user.name} next={next} max={STUDIO_NAME_MAX} editing={Boolean(current)} />
        </section>
      </div>
    </main>
  );
}
