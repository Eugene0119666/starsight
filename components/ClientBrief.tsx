"use client";

import Link from "next/link";
import { useState } from "react";
import type { ChairStyle, EventType, Layout, StyleId, TableShape, WeddingEvent } from "@/lib/types";
import { CHAIR_STYLES, SEAT_OPTIONS, chairStyleOf, seatsPerSet, tableSetCount } from "@/lib/table-sets";
import { fmtDate } from "@/components/EventCards";
import { rm } from "@/lib/budget";
import { EVENT_TYPES, eventTypeOf } from "@/lib/event-types";
import { STYLES, styleOf } from "@/lib/styles";

export function ClientBrief({ event, update }: { event: WeddingEvent; update: (patch: Partial<WeddingEvent>) => void }) {
  const [preview, setPreview] = useState(false);
  const { tableShape, seats: chosenSeats } = event.layout;
  const seats = seatsPerSet(tableShape, chosenSeats);
  const count = Math.min(Math.floor(1000 / seats), tableSetCount(event.guests, tableShape, chosenSeats));
  /** A new table shape or chair count keeps the number of table sets, so the guest count follows the seats. */
  function setSets(next: Partial<Pick<Layout, "tableShape" | "seats">>) {
    const shape = next.tableShape ?? tableShape;
    const wanted = "seats" in next ? next.seats : chosenSeats;
    const nextSeats = seatsPerSet(shape, wanted);
    update({
      layout: { ...event.layout, tableShape: shape, seats: nextSeats },
      guests: Math.min(Math.floor(1000 / nextSeats), count) * nextSeats,
    });
  }

  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Client brief</h2>
        {event.share.published && event.share.slug ? (
          <Link href={`/e/${event.share.slug}`} className="btn-ghost" target="_blank" rel="noopener noreferrer">View for client</Link>
        ) : (
          <button className="btn-ghost" type="button" aria-expanded={preview} onClick={() => setPreview((shown) => !shown)}>View for client</button>
        )}
      </div>
      {preview && (
        <div className="mb-4 rounded-xl border border-line bg-canvas p-4">
          <div className="text-xs text-muted">Client details preview</div>
          <p className="mt-1 font-semibold">{event.couple || "Untitled event"}</p>
          <p className="text-sm text-muted">{fmtDate(event.date)} · {event.venueName || "Venue TBC"} · {event.guests} guests</p>
          {event.budget !== null && <p className="text-sm text-muted">Budget · {rm(event.budget)}</p>}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="event-type">Event type</label>
          <select id="event-type" className="field" value={eventTypeOf(event.eventType).id} onChange={(e) => update({ eventType: e.target.value as EventType })}>
            {EVENT_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="event-style">Style</label>
          <select id="event-style" className="field" value={event.style} onChange={(e) => { const s = styleOf(e.target.value as StyleId); update({ style: s.id, palette: [...s.palette] }); }}>
            {STYLES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </div>
        <label className="sm:col-span-2"><span className="label">What the customer wants (optional)</span>
          <textarea id="event-notes" className="field min-h-[72px]" maxLength={500} value={event.notes} placeholder="For example: garden feel, lots of white flowers, a photo corner by the entrance." onChange={(e) => update({ notes: e.target.value })} />
        </label>
        <label><span className="label">Customer name</span><input className="field" value={event.couple} onChange={(e) => update({ couple: e.target.value })} /></label>
        <label><span className="label">Event date</span><input className="field" type="date" value={event.date} onChange={(e) => update({ date: e.target.value })} /></label>
        <label><span className="label">Venue name</span><input className="field" value={event.venueName} onChange={(e) => update({ venueName: e.target.value })} /></label>
        <label><span className="label">Client budget (MYR)</span><input className="field" type="number" min={0} step=".01" value={event.budget ?? ""} onChange={(e) => update({ budget: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })} /></label>
        <div>
          <label className="label" htmlFor="table-set-shape">Table</label>
          <select id="table-set-shape" className="field" value={tableShape}
            onChange={(e) => { const shape: TableShape = e.target.value === "long" ? "long" : "round"; setSets({ tableShape: shape, seats: SEAT_OPTIONS[shape].includes(seats) ? seats : undefined }); }}>
            <option value="round">Round table</option>
            <option value="long">Rectangle table</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="table-set-seats">Chairs per table</label>
          <select id="table-set-seats" className="field" value={seats} onChange={(e) => setSets({ seats: Number(e.target.value) })}>
            {SEAT_OPTIONS[tableShape].map((n) => <option key={n} value={n}>{n} chairs</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="table-set-chairs">Chair style</label>
          <select id="table-set-chairs" className="field" value={chairStyleOf(event.layout.chairStyle).id}
            onChange={(e) => update({ layout: { ...event.layout, chairStyle: e.target.value as ChairStyle } })}>
            {CHAIR_STYLES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="guest-count">Guests</label>
          <select id="guest-count" className="field" value={count * seats} onChange={(e) => update({ guests: Number(e.target.value) })}>
            {Array.from({ length: Math.floor(1000 / seats) + 1 }, (_, i) => <option key={i} value={i * seats}>{i * seats} guests · {i} {i === 1 ? "set" : "sets"}</option>)}
          </select>
        </div>
      </div>
    </section>
  );
}
