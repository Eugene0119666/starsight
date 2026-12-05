"use client";

import Link from "next/link";
import { useState } from "react";
import dynamic from "next/dynamic";
import { ArrowRight, ArrowUpRight, Box, ClipboardList, Package, Palette, Send, Wallet } from "lucide-react";
import { TopBar } from "@/components/TopBar";
import { EventCard, NewEventButton, NewEventCard } from "@/components/EventCards";
import { useDB } from "@/lib/store";
import { dashboard } from "@/lib/metrics";
import { styleOf } from "@/lib/styles";
import { QUICK_PALETTES, type Palette as Colors } from "@/components/PaletteEditor";

const VenueScene = dynamic(() => import("@/components/VenueScene"), { ssr: false });

const steps = [
  { icon: ClipboardList, title: "Brief & space", sub: "Guests, venue, sizes in cm" },
  { icon: Palette, title: "Concept", sub: "Style, colour themes" },
  { icon: Package, title: "Items", sub: "Vendors’ items, fit check" },
  { icon: Box, title: "Layout", sub: "See the venue in 3D" },
  { icon: Wallet, title: "Quote & share", sub: "Quote, link, client sign-off" },
];

const demo = styleOf("malay");

export default function OverviewPage() {
  const db = useDB();
  const [palette, setPalette] = useState<Colors>([...demo.palette]);
  const recent = [...db.events].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 2);
  const d = dashboard(db.events, db.items);
  const stats = [
    { label: "Client links sent", value: String(d.linksSent) },
    { label: "Approved by client", value: String(d.approved) },
    { label: "Changes requested", value: String(d.changesRequested) },
    { label: "Median time to send a link", value: d.medianMinutesToLink === null ? "—" : `${d.medianMinutesToLink} min` },
    { label: "Items waiting for review", value: String(d.itemsInReview + d.itemsNeedModel), href: "/items" },
    { label: "Placed items that do not fit", value: String(d.placementsNotFitting), bad: d.placementsNotFitting > 0 },
  ];

  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Overview" }]} />
      <main className="mx-auto max-w-6xl px-6 py-8 lg:px-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Studio overview</h1>
            <p className="mt-1 text-muted">Turn a couple’s brief into a venue they can see, a budget they can trust.</p>
          </div>
          <NewEventButton />
        </div>

        <section className="mt-7 grid overflow-hidden rounded-3xl border border-line bg-hero md:grid-cols-[1fr_1.1fr]">
          <div className="flex flex-col justify-center gap-5 p-8 lg:p-10">
            <div className="text-[11px] font-semibold tracking-[0.18em] text-forest">FEATURED EVENT</div>
            <h2 className="font-serif text-5xl leading-[1.02] tracking-tight lg:text-6xl">
              See the wedding
              <br />
              before it’s built.
            </h2>
            <p className="max-w-sm text-sm leading-relaxed text-muted">
              Aisyah & Daniel: a traditional Malay nikah for 400 guests in a community dewan. Drag to look around the pelamin, aisle and
              tables.
            </p>
            <Link href="/events/aisyah-daniel" className="inline-flex w-fit items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-canvas hover:bg-white">
              Open event <ArrowUpRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="relative min-h-[320px] border-t border-line md:border-l md:border-t-0">
            <VenueScene
              venueType="Dewan"
              guests={240}
              palette={palette}
              layout={{ tableShape: "round", focal: "pelamin", aisle: true, florals: "lush", lighting: "warm" }}
            />
            <div className="absolute inset-x-4 bottom-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1.5 rounded-full bg-canvas/75 p-1.5 backdrop-blur">
                {QUICK_PALETTES.slice(0, 6).map((q) => {
                  const on = q.palette.every((c, i) => c === palette[i]);
                  return (
                    <button
                      key={q.label}
                      title={q.label}
                      aria-label={`Try ${q.label} colours`}
                      onClick={() => setPalette([...q.palette] as Colors)}
                      className={`flex overflow-hidden rounded-full border-2 transition hover:scale-110 ${on ? "border-ink" : "border-transparent"}`}
                    >
                      {q.palette.map((c, i) => (
                        <span key={i} className="h-5 w-2" style={{ background: c }} />
                      ))}
                    </button>
                  );
                })}
              </div>
              <span className="pointer-events-none rounded-full bg-canvas/75 px-3 py-1.5 text-[11px] text-ink/80 backdrop-blur">Try a palette · drag to look around</span>
            </div>
          </div>
        </section>

        <h3 className="mt-9 text-lg font-bold">From brief to sign-off</h3>
        <div className="card mt-3 grid grid-cols-2 gap-4 p-4 md:grid-cols-5">
          {steps.map(({ icon: Icon, title, sub }) => (
            <div key={title} className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sage-tint text-forest">
                <Icon className="h-5 w-5" strokeWidth={1.7} />
              </span>
              <div className="leading-tight">
                <div className="text-sm font-semibold">{title}</div>
                <div className="text-xs text-muted">{sub}</div>
              </div>
            </div>
          ))}
        </div>

        <h3 className="mt-9 text-lg font-bold">Studio numbers</h3>
        <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          {stats.map((s) => {
            const body = (
              <>
                <div className="text-xs text-muted">{s.label}</div>
                <div className={`mt-1 text-2xl font-bold tabular-nums ${s.bad ? "text-red-300" : ""}`}>{s.value}</div>
              </>
            );
            return s.href ? (
              <Link key={s.label} href={s.href} className="card p-4 transition hover:border-sage/50">
                {body}
              </Link>
            ) : (
              <div key={s.label} className="card p-4">
                {body}
              </div>
            );
          })}
        </div>

        <div className="mt-9 flex items-center justify-between">
          <h3 className="text-lg font-bold">Recent events</h3>
          <Link href="/events" className="flex items-center gap-1 text-sm font-semibold text-forest hover:underline">
            All events <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {recent.map((e) => (
            <EventCard key={e.id} e={e} />
          ))}
          <NewEventCard />
        </div>

        <p className="mt-10 flex items-center gap-2 text-xs text-muted">
          <Send className="h-3.5 w-3.5" /> Private synced workspace: your draft events, items, and uploaded assets stay private to your account across devices until you publish a client link.
        </p>
      </main>
    </>
  );
}
