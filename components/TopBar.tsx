import Link from "next/link";
import { ChevronRight } from "lucide-react";

export function TopBar({ crumbs, badge = "Synced workspace" }: { crumbs: { label: string; href?: string }[]; badge?: string }) {
  return (
    <div className="flex items-center justify-between border-b border-line px-6 py-3.5 lg:px-10">
      <nav className="flex items-center gap-2 text-sm">
        {crumbs.map((c, i) => (
          <span key={i} className="flex items-center gap-2">
            {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-muted" />}
            {c.href ? (
              <Link href={c.href} className="text-muted hover:text-ink">
                {c.label}
              </Link>
            ) : (
              <span className="font-semibold text-ink">{c.label}</span>
            )}
          </span>
        ))}
      </nav>
      {badge && <span className="pill">{badge}</span>}
    </div>
  );
}
