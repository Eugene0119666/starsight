"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, CalendarDays, Plus, Users } from "lucide-react";
import { createEvent, eventStatus } from "@/lib/store";
import { styleOf } from "@/lib/styles";
import type { WeddingEvent } from "@/lib/types";

export function useNewEvent() {
  const router = useRouter();
  return () => router.push(`/events/${createEvent().id}`);
}

export function NewEventButton({ label = "New event" }: { label?: string }) {
  const go = useNewEvent();
  return (
    <button onClick={go} className="btn-primary px-5 py-3">
      <Plus className="h-4 w-4" /> {label}
    </button>
  );
}

export function Swatches({ colors, className = "h-6 w-6" }: { colors: readonly string[]; className?: string }) {
  return (
    <div className="flex">
      {colors.map((c, i) => (
        <span key={i} className={`${className} -ml-1.5 rounded-full border-2 border-card first:ml-0`} style={{ background: c }} />
      ))}
    </div>
  );
}

export function fmtDate(d: string) {
  if (!d) return "Date TBC";
  const t = new Date(d + "T00:00:00");
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" });
}

/** Cover: latest captured view, else a palette band. */
export function EventCover({ e, className = "h-36" }: { e: WeddingEvent; className?: string }) {
  if (e.shots.length) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={e.shots.at(-1)} alt="" className={`${className} w-full object-cover`} />;
  }
  const [a, b, c, d] = e.palette;
  return (
    <div className={`${className} relative w-full overflow-hidden`} style={{ background: a }}>
      <div className="absolute inset-y-0 right-0 w-1/2" style={{ background: `linear-gradient(90deg, ${a}, ${b}22)` }} />
      <div className="absolute bottom-0 left-0 right-0 flex h-2">
        {[a, b, c, d].map((x, i) => (
          <span key={i} className="flex-1" style={{ background: x }} />
        ))}
      </div>
      <div className="absolute left-1/2 top-[58%] h-24 w-40 -translate-x-1/2 -translate-y-1/2 rounded-t-full border-[6px] border-b-0 opacity-80" style={{ borderColor: d }} />
      <div className="absolute left-1/2 top-[70%] flex -translate-x-1/2 gap-2">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-3 w-3 rounded-full" style={{ background: c }} />
        ))}
      </div>
    </div>
  );
}

export function EventCard({ e }: { e: WeddingEvent }) {
  return (
    <Link href={`/events/${e.id}`} className="group card overflow-hidden transition hover:-translate-y-0.5 hover:border-sage/50">
      <div className="relative">
        <EventCover e={e} />
        <span className="pill absolute left-3 top-3 bg-canvas/85 backdrop-blur">{eventStatus(e)}</span>
      </div>
      <div className="border-t border-line px-4 py-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate font-semibold">{e.couple || "Untitled event"}</div>
            <div className="text-xs text-muted">
              {styleOf(e.style).label} · {e.venueType}
            </div>
          </div>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-muted transition group-hover:text-forest" />
        </div>
        <div className="mt-3 flex items-center justify-between text-xs text-muted">
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <CalendarDays className="h-3.5 w-3.5" /> {fmtDate(e.date)}
            </span>
            <span className="flex items-center gap-1">
              <Users className="h-3.5 w-3.5" /> {e.guests}
            </span>
          </span>
          <Swatches colors={e.palette} className="h-4 w-4" />
        </div>
      </div>
    </Link>
  );
}

export function NewEventCard() {
  const go = useNewEvent();
  return (
    <button
      onClick={go}
      className="flex min-h-[230px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line bg-sage-tint/50 text-sm font-semibold text-forest transition hover:border-sage/50 hover:bg-sage-tint"
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-sage-soft">
        <Plus className="h-4 w-4" />
      </span>
      New event
    </button>
  );
}
