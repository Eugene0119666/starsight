import type { Metadata } from "next";
import Link from "next/link";
import { Compass, Sparkles } from "lucide-react";
import { BRAND } from "@/lib/styles";

export const metadata: Metadata = {
  title: "Page not found",
};

/** Shown for any address that has no page, and wherever a page calls notFound(). */
export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-5 py-12">
      <div className="w-full max-w-md text-center">
        <Link href="/" className="inline-flex items-center justify-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sage text-canvas">
            <Sparkles className="h-5 w-5" strokeWidth={1.8} />
          </span>
          <span className="text-2xl font-bold tracking-tight text-ink">
            {BRAND}
            <span className="text-sage">.</span>
          </span>
        </Link>

        <section className="card mt-6 p-7">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-sage-soft text-forest">
            <Compass className="h-5 w-5" strokeWidth={1.8} />
          </span>
          <div className="mt-4 text-[11px] font-semibold tracking-[0.16em] text-forest">404</div>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight">This page doesn’t exist</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            The link may be mistyped, or the page was moved. If a planner sent you this link, ask them for a new one.
          </p>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Link href="/" className="btn-primary justify-center py-2.5 text-sm">
              Go to Overview
            </Link>
            <Link href="/events" className="btn-ghost justify-center py-2.5 text-sm">
              Your events
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
