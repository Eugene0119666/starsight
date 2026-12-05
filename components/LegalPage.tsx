import Link from "next/link";
import type { ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { BRAND } from "@/lib/styles";

/** Shared shell for the public privacy and terms pages (no sign-in needed; Google's consent screen links here). */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="min-h-screen bg-canvas px-5 py-12">
      <div className="mx-auto max-w-2xl">
        <Link href="/login" className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sage text-canvas">
            <Sparkles className="h-5 w-5" strokeWidth={1.8} />
          </span>
          <span className="text-xl font-bold tracking-tight text-ink">
            {BRAND}
            <span className="text-sage">.</span>
          </span>
        </Link>
        <article className="card mt-6 space-y-4 p-7 text-sm leading-relaxed text-ink/90 [&_h2]:mt-6 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-ink [&_li]:ml-5 [&_li]:list-disc">
          <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
          <p className="text-xs text-muted">Last updated {updated}</p>
          {children}
        </article>
        <p className="mt-4 flex gap-4 text-xs text-muted">
          <Link href="/privacy" className="hover:underline">Privacy</Link>
          <Link href="/terms" className="hover:underline">Terms</Link>
          <Link href="/login" className="hover:underline">Sign in</Link>
        </p>
      </div>
    </main>
  );
}
