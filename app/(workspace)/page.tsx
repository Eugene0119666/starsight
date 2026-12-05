"use client";

import Link from "next/link";
import { ArrowRight, ArrowUpRight, Box, Camera, ReceiptText } from "lucide-react";
import { TopBar } from "@/components/TopBar";
import { EventCard, NewEventButton } from "@/components/EventCards";
import { ShowcaseHero } from "@/components/ShowcaseHero";
import { HALL_EVENT_ID } from "@/lib/seed";
import { useDB } from "@/lib/store";

const steps = [
  { icon: Camera, title: "Build the venue", description: "Upload one front photo and enter the room dimensions." },
  { icon: Box, title: "Arrange the layout", description: "Add decor, move table sets, and capture views in 3D." },
  { icon: ReceiptText, title: "Prepare a quote", description: "See the cost of the items and update the event budget." },
];

export default function OverviewPage() {
  const { events } = useDB();
  const recent = [...events].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3);
  const example = events.find((event) => event.id === HALL_EVENT_ID);

  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Overview" }]} badge="" />
      <main className="mx-auto max-w-7xl px-5 py-7 sm:px-8 lg:px-10">
        <section className="grid overflow-hidden rounded-3xl border border-line bg-card lg:grid-cols-[0.85fr_1.15fr]">
          <div className="flex flex-col justify-center px-6 py-9 sm:px-10 sm:py-12">
            <h1 className="max-w-xl font-serif text-[clamp(2.65rem,5vw,4.65rem)] leading-[.99] tracking-tight">
              Plan your wedding<br className="hidden sm:block" /> venue in 3D
            </h1>
            <p className="mt-5 max-w-md text-sm leading-relaxed text-muted sm:text-base">
              Start with a venue photo. Arrange tables and decor in a 3D room, then turn your layout into a quote.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <NewEventButton label="Start from a photo" />
              {example && <Link href={`/events/${HALL_EVENT_ID}?step=layout`} className="btn-ghost">Try the example <ArrowUpRight className="h-4 w-4" /></Link>}
            </div>
          </div>
          <ShowcaseHero />
        </section>

        <ol aria-label="Event workflow" className="mt-5 grid gap-3 md:grid-cols-3">
          {steps.map(({ icon: Icon, title, description }) => (
            <li key={title} className="flex items-start gap-3 rounded-2xl border border-line bg-panel p-4">
              <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-forest" />
              <div>
                <h2 className="text-sm font-semibold">{title}</h2>
                <p className="mt-1 text-xs leading-relaxed text-muted">{description}</p>
              </div>
            </li>
          ))}
        </ol>

        <section className="mt-9">
          <div className="mb-3 flex items-center justify-between gap-4">
            <h2 className="text-lg font-bold">Recent events</h2>
            <Link href="/events" className="flex items-center gap-1 text-sm font-semibold text-forest hover:underline">
              All events <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          {recent.length ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{recent.map((event) => <EventCard key={event.id} e={event} />)}</div>
            : <p className="rounded-2xl border border-line p-4 text-sm text-muted">New events will appear here.</p>}
        </section>

        <p className="mt-10 text-xs text-muted">
          Private synced workspace: your draft events, items and uploaded assets stay private to your account across devices until you publish a client link.
        </p>
      </main>
    </>
  );
}
