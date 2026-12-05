"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarHeart,
  CircleHelp,
  Coins,
  CreditCard,
  FolderOpen,
  LayoutGrid,
  LogOut,
  Package,
  Shield,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { BRAND, STUDIO } from "@/lib/styles";

const nav = [
  { href: "/", label: "Overview", icon: LayoutGrid, match: (p: string) => p === "/" },
  { href: "/events", label: "Events", icon: CalendarHeart, match: (p: string) => p.startsWith("/events") },
  { href: "/assets", label: "Assets", icon: FolderOpen, match: (p: string) => p.startsWith("/assets") },
  { href: "/customers", label: "Customers", icon: Wallet, match: (p: string) => p.startsWith("/customers") },
  { href: "/credits", label: "Credits", icon: Coins, match: (p: string) => p.startsWith("/credits") },
  { href: "/billing", label: "Plans & credits", icon: CreditCard, match: (p: string) => p.startsWith("/billing") },
];

const adminNav = [
  { href: "/admin/users", label: "Users & Quotas", icon: Users, match: (p: string) => p.startsWith("/admin/users") },
  { href: "/admin/hi3d", label: "Hi3D Connection", icon: Shield, match: (p: string) => p.startsWith("/admin/hi3d") },
];

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sage text-canvas">
        <Sparkles className="h-5 w-5" strokeWidth={1.8} />
      </span>
      <span className="text-[22px] font-bold tracking-tight text-ink">
        {BRAND}
        <span className="text-sage">.</span>
      </span>
    </Link>
  );
}

export function Sidebar() {
  const path = usePathname();
  const { user, credits, signOut } = useAuth();
  const initial = (user.name || user.email || "P").slice(0, 1).toUpperCase();

  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-panel px-4 py-5 md:flex">
      <Logo />
      <div className="mt-6 flex items-center gap-3 rounded-2xl border border-line bg-card px-3 py-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sage-soft text-sm font-bold text-forest">S</span>
        <div className="min-w-0 leading-tight">
          <div className="truncate text-sm font-semibold">{STUDIO}</div>
          <div className="text-xs text-muted">{user.role === "admin" ? "Admin access" : "Planner workspace"}</div>
        </div>
      </div>

      <div className="mt-7 px-2 text-[11px] font-semibold tracking-[0.14em] text-muted">WORKSPACE</div>
      <nav className="mt-2 flex flex-col gap-1">
        {nav.map(({ href, label, icon: Icon, match }) => {
          const active = match(path);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm transition ${
                active ? "border border-sage/60 bg-sage-soft font-semibold text-ink" : "border border-transparent text-ink/80 hover:bg-sage-tint"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4" strokeWidth={1.8} />
                {label}
              </span>
              {href === "/credits" && (
                <span className="rounded-md bg-canvas px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-forest">
                  {credits.available}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {user.role === "admin" && (
        <>
          <div className="mt-6 px-2 text-[11px] font-semibold tracking-[0.14em] text-muted">ADMIN</div>
          <nav className="mt-2 flex flex-col gap-1">
            {adminNav.map(({ href, label, icon: Icon, match }) => {
              const active = match(path);
              return (
                <Link
                  key={href}
                  href={href}
                  className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm transition ${
                    active ? "border border-sage/60 bg-sage-soft font-semibold text-ink" : "border border-transparent text-ink/80 hover:bg-sage-tint"
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.8} />
                  {label}
                </Link>
              );
            })}
          </nav>
        </>
      )}

      <div className="mt-auto">
        <Link href="/events/nurul-hakim?step=layout" className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm text-ink/80 hover:bg-sage-tint">
          <CircleHelp className="h-4 w-4" strokeWidth={1.8} />
          Example venue
        </Link>
        <div className="mt-3 border-t border-line px-1 pt-4">
          <div className="flex items-center gap-2.5">
            {user.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" className="h-8 w-8 shrink-0 rounded-full border border-line object-cover" />
            ) : (
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sage-soft text-sm font-semibold text-forest">
                {initial}
              </span>
            )}
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-sm font-semibold">{user.name}</div>
              <div className="truncate text-[11px] text-muted">{user.email}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-card px-3 py-2 text-xs font-semibold text-ink/90 transition hover:bg-sage-soft"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </div>
    </aside>
  );
}

/** Small top bar for phones, where the sidebar is hidden. */
export function MobileNav() {
  const path = usePathname();
  const { user, signOut } = useAuth();
  const items = user.role === "admin" ? [...nav, ...adminNav] : nav;

  return (
    <div className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-line bg-panel/95 px-4 py-3 backdrop-blur md:hidden">
      <Logo />
      <div className="flex items-center gap-1 overflow-x-auto">
        {items.map(({ href, icon: Icon, match, label }) => (
          <Link
            key={href}
            href={href}
            aria-label={label}
            aria-current={match(path) ? "page" : undefined}
            className={`rounded-lg p-2 ${match(path) ? "bg-sage-soft text-forest" : "text-muted"}`}
          >
            <Icon className="h-5 w-5" />
          </Link>
        ))}
        <button type="button" onClick={() => void signOut()} aria-label="Sign out" className="rounded-lg p-2 text-muted hover:text-ink">
          <LogOut className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
