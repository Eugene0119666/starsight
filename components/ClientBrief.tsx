"use client";

import Link from "next/link";
import { useState } from "react";
import type { TableShape, WeddingEvent } from "@/lib/types";
import { seatsPerSet, tableSetCount } from "@/lib/table-sets";
import { fmtDate } from "@/components/EventCards";
import { rm } from "@/lib/budget";

export function ClientBrief({ event, update }: { event: WeddingEvent; update: (patch: Partial<WeddingEvent>) => void }) {
  const [preview, setPreview] = useState(false);
  const seats = seatsPerSet(event.layout.tableShape);
  const count = Math.min(Math.floor(1000 / seats), tableSetCount(event.guests, event.layout.tableShape));
  function setShape(shape: TableShape) {
    const nextSeats = seatsPerSet(shape);
    update({
      layout: { ...event.layout, tableShape: shape },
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
          <label className="label" htmlFor="table-set-shape">Table and chairs</label>
          <select id="table-set-shape" className="field" value={event.layout.tableShape} onChange={(e) => setShape(e.target.value === "long" ? "long" : "round")}>
            <option value="round">Round table + 10 chairs</option>
            <option value="long">Rectangle table + 12 chairs</option>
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
