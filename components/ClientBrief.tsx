"use client";

import Link from "next/link";
import { useState } from "react";
import type { ChairStyle, Layout, TableShape, WeddingEvent } from "@/lib/types";
import { CHAIR_STYLES, SEAT_OPTIONS, chairStyleOf, seatsPerSet, tableSetCount } from "@/lib/table-sets";
import { fmtDate } from "@/components/EventCards";
import { rm } from "@/lib/budget";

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
        <label><span className="label">Customer name</span><input className="field" value={event.couple} onChange={(e) => update({ couple: e.target.value })} /></label>
        <label><span className="label">Wedding date</span><input className="field" type="date" value={event.date} onChange={(e) => update({ date: e.target.value })} /></label>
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
