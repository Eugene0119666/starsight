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
  Pencil,
  PlugZap,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { BRAND } from "@/lib/styles";

type NavItem = { href: string; label: string; short?: string; icon: typeof LayoutGrid; match: (p: string) => boolean };

const nav: NavItem[] = [
  { href: "/", label: "Overview", icon: LayoutGrid, match: (p: string) => p === "/" },
  { href: "/events", label: "Events", icon: CalendarHeart, match: (p: string) => p.startsWith("/events") },
  { href: "/assets", label: "Assets", icon: FolderOpen, match: (p: string) => p.startsWith("/assets") },
  { href: "/customers", label: "Customers", icon: Wallet, match: (p: string) => p.startsWith("/customers") },
  { href: "/credits", label: "Credits", icon: Coins, match: (p: string) => p.startsWith("/credits") },
  { href: "/billing", label: "Plans & credits", short: "Plans", icon: CreditCard, match: (p: string) => p.startsWith("/billing") },
];

/** Admins run the platform, not events: users and their credits, and the Hi3D connection. */
const adminNav: NavItem[] = [
  { href: "/admin/users", label: "Users & credits", short: "Users", icon: Users, match: (p: string) => p.startsWith("/admin/users") },
  { href: "/admin/hi3d", label: "Connections", icon: PlugZap, match: (p: string) => p.startsWith("/admin/hi3d") },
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

export function Sidebar({ admin = false }: { admin?: boolean }) {
  const path = usePathname();
  const { user, studio, credits, signOut } = useAuth();
  const initial = (user.name || user.email || "P").slice(0, 1).toUpperCase();
  const studioName = studio || user.name || "Your studio";
  const items = admin ? adminNav : nav;

  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-panel px-4 py-5 md:flex">
      <Logo />
      {admin ? (
        <div className="mt-6 rounded-2xl border border-line bg-card px-3 py-3 leading-tight">
          <div className="text-sm font-semibold">Admin console</div>
          <div className="text-xs text-muted">Users, credits and connections</div>
        </div>
      ) : (
        <Link
          href="/welcome?next=%2F"
          title="Change studio name"
          className="group mt-6 flex items-center gap-3 rounded-2xl border border-line bg-card px-3 py-3 hover:border-sage/50"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sage-soft text-sm font-bold text-forest">
            {studioName.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-sm font-semibold">{studioName}</div>
            <div className="text-xs text-muted">Planner workspace</div>
          </div>
          <Pencil className="h-3.5 w-3.5 shrink-0 text-muted opacity-0 transition group-hover:opacity-100" />
        </Link>
      )}

      <div className="mt-7 px-2 text-[11px] font-semibold tracking-[0.14em] text-muted">{admin ? "ADMIN" : "WORKSPACE"}</div>
      <nav className="mt-2 flex flex-col gap-1">
        {items.map(({ href, label, icon: Icon, match }) => {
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
              {!admin && href === "/credits" && (
                <span className="rounded-md bg-canvas px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-forest">
                  {credits.available}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto">
        {!admin && (
          <Link href="/events/nurul-hakim?step=layout" className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm text-ink/80 hover:bg-sage-tint">
            <CircleHelp className="h-4 w-4" strokeWidth={1.8} />
            Example venue
          </Link>
        )}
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

/** Top bar for phones, where the sidebar is hidden: logo, credits and sign out, then every page with its name. */
export function MobileNav({ admin = false }: { admin?: boolean }) {
  const path = usePathname();
  const { credits, signOut } = useAuth();
  const items: NavItem[] = admin ? adminNav : nav;

  return (
    <div className="sticky top-0 z-20 border-b border-line bg-panel/95 backdrop-blur md:hidden">
      <div className="flex items-center justify-between gap-2 px-4 pt-3">
        <Logo />
        <div className="flex items-center gap-1.5">
          {!admin && (
            <Link
              href="/credits"
              className="flex items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs font-semibold tabular-nums text-forest"
              aria-label={`${credits.available} credits left`}
            >
              <Coins className="h-3.5 w-3.5" />
              {credits.available}
            </Link>
          )}
          <button type="button" onClick={() => void signOut()} aria-label="Sign out" className="rounded-lg p-2 text-muted hover:text-ink">
            <LogOut className="h-5 w-5" />
          </button>
        </div>
      </div>
      <nav className="grid px-1 pb-2 pt-2" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map(({ href, icon: Icon, match, label, short }) => {
          const active = match(path);
          return (
            <Link
              key={href}
              href={href}
              aria-label={label}
              aria-current={active ? "page" : undefined}
              className={`flex min-w-0 flex-col items-center gap-0.5 rounded-lg py-1.5 text-[11px] leading-tight ${
                active ? "bg-sage-soft font-semibold text-forest" : "text-muted hover:text-ink"
              }`}
            >
              <Icon className="h-5 w-5" strokeWidth={1.8} />
              <span className="w-full truncate text-center">{short ?? label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
