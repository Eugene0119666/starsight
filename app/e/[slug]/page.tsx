"use client";

import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { useState } from "react";
import { CalendarDays, CheckCircle2, MapPin, MessageSquare, Users } from "lucide-react";
import { Swatches, fmtDate } from "@/components/EventCards";
import { addFeedback, findBySlug, useDB, useHydrated } from "@/lib/store";
import { BRAND, styleOf } from "@/lib/styles";
import { rm, totals } from "@/lib/budget";

const VenueScene = dynamic(() => import("@/components/VenueScene"), { ssr: false });

export default function ProposalPage() {
  const { slug } = useParams<{ slug: string }>();
  const db = useDB();
  const hydrated = useHydrated();
  const ev = findBySlug(db, slug);
  const [view, setView] = useState<number | "3d">(0);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [sent, setSent] = useState<null | "approve" | "changes">(null);
  const [err, setErr] = useState<string | null>(null);

  if (!hydrated) return null;
  if (!ev)
    return (
      <main className="flex min-h-screen items-center justify-center p-6 text-center">
        <div>
          <h1 className="text-xl font-bold">This proposal isn’t available</h1>
          <p className="mt-1 text-sm text-muted">The link may be wrong, or your planner has closed it.</p>
        </div>
      </main>
    );

  const concept = ev.concept;
  const t = totals(ev);
  const shots = ev.shots;
  const current = view === "3d" || shots.length === 0 ? "3d" : view;

  const send = (decision: "approve" | "changes") => {
    if (decision === "changes" && !note.trim()) return setErr("Tell your planner what you’d like to change.");
    setErr(null);
    addFeedback(ev.id, { name: name.trim(), decision, note: note.trim() });
    setSent(decision);
  };

  return (
    <main className="mx-auto max-w-5xl px-5 pb-16 pt-6">
      <header className="flex items-center justify-between">
        <span className="text-sm font-bold">
          {BRAND}
          <span className="text-sage">.</span>
          <span className="ml-2 font-normal text-muted">Studio Bunga</span>
        </span>
        <span className="pill">Wedding proposal</span>
      </header>

      <section className="mt-8">
        <div className="text-[11px] font-semibold tracking-[0.18em] text-forest">{styleOf(ev.style).label.toUpperCase()}</div>
        <h1 className="mt-2 font-serif text-4xl tracking-tight sm:text-5xl">{ev.couple}</h1>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
          <span className="flex items-center gap-1.5">
            <CalendarDays className="h-4 w-4" /> {fmtDate(ev.date)}
          </span>
          <span className="flex items-center gap-1.5">
            <MapPin className="h-4 w-4" /> {ev.venueName || ev.venueType}
          </span>
          <span className="flex items-center gap-1.5">
            <Users className="h-4 w-4" /> {ev.guests} guests
          </span>
        </div>
      </section>

      <section className="mt-6">
        <div className="relative h-[300px] overflow-hidden rounded-3xl border border-line sm:h-[440px]">
          {current === "3d" ? (
            <VenueScene venueType={ev.venueType} guests={ev.guests} palette={ev.palette} layout={ev.layout} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shots[current]} alt={`View ${current + 1}`} className="h-full w-full object-cover" />
          )}
          {current === "3d" && (
            <div className="pointer-events-none absolute left-3 top-3 rounded-lg bg-canvas/80 px-2.5 py-1 text-xs text-muted backdrop-blur">Drag to look around</div>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {shots.map((s, i) => (
            <button key={i} onClick={() => setView(i)} className={`h-14 w-20 overflow-hidden rounded-lg border-2 ${current === i ? "border-sage" : "border-line"}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
          <button
            onClick={() => setView("3d")}
            className={`h-14 rounded-lg border-2 px-4 text-sm font-semibold ${current === "3d" ? "border-sage text-forest" : "border-line text-muted"}`}
          >
            3D view
          </button>
        </div>
        <p className="mt-2 text-xs text-muted">Preview for discussion — final decor, sizes and placement are confirmed with your planner.</p>
      </section>

      <section className="mt-10 grid gap-8 md:grid-cols-[1.4fr_1fr]">
        <div>
          {concept && (
            <>
              <h2 className="font-serif text-2xl">{concept.headline}</h2>
              <p className="mt-2 text-sm leading-relaxed text-ink/80">{concept.mood}</p>
              <div className="mt-5 divide-y divide-line rounded-2xl border border-line">
                {concept.elements.map((el, i) => (
                  <div key={i} className="px-4 py-3">
                    <div className="text-sm font-semibold">{el.name}</div>
                    {el.note && <div className="text-sm text-muted">{el.note}</div>}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
        <aside className="space-y-4">
          <div className="card p-5">
            <div className="text-sm font-semibold">Palette</div>
            <div className="mt-3">
              <Swatches colors={ev.palette} className="h-9 w-9" />
            </div>
          </div>
          {ev.share.showBudget && (
            <div className="card p-5">
              <div className="text-sm text-muted">Estimated total</div>
              <div className="mt-1 text-3xl font-bold tabular-nums">{rm(t.total)}</div>
              <div className="mt-1 text-xs text-muted">About {rm(t.perGuest)} per guest · subject to final vendor quotes</div>
            </div>
          )}
        </aside>
      </section>

      <section className="card mt-10 p-6">
        {sent ? (
          <div className="py-4 text-center">
            <CheckCircle2 className="mx-auto h-8 w-8 text-forest" />
            <div className="mt-2 font-semibold">{sent === "approve" ? "Thank you — your planner has been told you approve." : "Thanks — your planner will look at your changes."}</div>
            <button className="btn-ghost mt-4" onClick={() => setSent(null)}>
              Send another response
            </button>
          </div>
        ) : (
          <>
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <MessageSquare className="h-5 w-5 text-forest" /> What do you think?
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_2fr]">
              <div>
                <label className="label" htmlFor="nm">
                  Your name
                </label>
                <input id="nm" className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Aisyah" />
              </div>
              <div>
                <label className="label" htmlFor="nt">
                  Comments
                </label>
                <textarea id="nt" rows={3} className="field resize-y" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Colours, pelamin, table layout, anything you’d like changed…" />
              </div>
            </div>
            {err && <p className="mt-2 text-sm text-red-400">{err}</p>}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button className="btn-ghost" onClick={() => send("changes")}>
                Request changes
              </button>
              <button className="btn-primary" onClick={() => send("approve")}>
                <CheckCircle2 className="h-4 w-4" /> Approve concept
              </button>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
