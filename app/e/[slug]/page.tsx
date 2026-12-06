"use client";

import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CalendarDays, CheckCircle2, Download, MapPin, MessageSquare, RefreshCw, Users } from "lucide-react";
import { Swatches, fmtDate } from "@/components/EventCards";
import { ItemThumb, sizeText } from "@/components/ItemThumb";
import { BRAND, styleOf } from "@/lib/styles";
import { rm, totals } from "@/lib/budget";
import { fmtSen, itemLines, itemQuote } from "@/lib/quote";
import { fetchShare, sendFeedback } from "@/lib/share-client";
import { downloadUrl, viewFileName } from "@/lib/view-files";
import { sharedModelPath } from "@/lib/assets";
import type { ShareSnapshot } from "@/lib/share-server";
import type { Theme } from "@/lib/types";

const VenueScene = dynamic(() => import("@/components/VenueScene"), { ssr: false });
const ItemScene = dynamic(() => import("@/components/ItemScene"), { ssr: false });

/**
 * The guest proposal page (`/e/[slug]`).
 * Read-only preview of explicitly published proposal data and published models only (never reads
 * private planner drafts or browser storage), with accept/changes responses scoped to the exact
 * published proposal revision.
 */
export default function ProposalPage() {
  const { slug } = useParams<{ slug: string }>();
  const [snap, setSnap] = useState<ShareSnapshot | null | "loading">("loading");
  const [view, setView] = useState<number | "3d" | "items">(0);
  const [themeIdx, setThemeIdx] = useState(0);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [sent, setSent] = useState<null | "approve" | "changes">(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [staleRevision, setStaleRevision] = useState(false);

  const loadSnapshot = useCallback(async () => {
    setSnap("loading");
    setStaleRevision(false);
    setErr(null);
    const s = await fetchShare(slug);
    setSnap(
      s && {
        ...s,
        event: {
          ...s.event,
          space: {
            ...s.event.space,
            venueModel: s.event.space.venueModel ? sharedModelPath(slug, s.event.space.venueModel) : null,
          },
        },
        items: s.items.map((i) => (i.modelUrl ? { ...i, modelUrl: sharedModelPath(slug, i.modelUrl) } : i)),
      },
    );
  }, [slug]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  if (snap === "loading") return <main className="p-10 text-center text-sm text-muted">Loading…</main>;

  const ev = snap?.event ?? null;
  const items = snap?.items ?? [];
  const revision = snap?.revision ?? 1;

  if (!ev)
    return (
      <main className="flex min-h-screen items-center justify-center p-6 text-center">
        <div>
          <h1 className="text-xl font-bold">This page isn’t available</h1>
          <p className="mt-1 text-sm text-muted">The link may be wrong, or your planner has closed it.</p>
        </div>
      </main>
    );

  const concept = ev.concept;
  const t = totals(ev, items);
  const q = itemQuote(ev, items);
  const placed = itemLines(ev.placements, items);
  const byId = new Map(items.map((i) => [i.id, i]));
  const shots = ev.shots;
  const hasItems = Boolean(ev.space.venueModel) || ev.placements.some((p) => byId.has(p.itemId));
  // with no captured views, open on the vendors' items in the space (to scale) when there are any
  const current = view === "3d" || view === "items" ? view : shots.length === 0 ? (hasItems ? "items" : "3d") : view;

  const same = (a: Theme["palette"], b: Theme["palette"]) => a.every((c, i) => c.toLowerCase() === b[i]?.toLowerCase());
  const themes: Theme[] = [{ name: "Planner’s pick", palette: ev.palette }, ...ev.themes.filter((th) => !same(th.palette, ev.palette))];
  const theme = themes[Math.min(themeIdx, themes.length - 1)];

  const send = async (decision: "approve" | "changes") => {
    if (decision === "changes" && !note.trim()) return setErr("Tell your planner what you’d like to change.");
    setErr(null);
    setStaleRevision(false);
    setBusy(true);
    const withTheme = themeIdx > 0 ? `${note.trim()}${note.trim() ? "\n" : ""}Colour theme: ${theme.name}` : note.trim();
    const f = { name: name.trim().slice(0, 80), decision, note: withTheme.slice(0, 1000) };
    const r = await sendFeedback(slug, f, revision);
    setBusy(false);
    if (r === "ok") return setSent(decision);
    if (r === "stale_revision") {
      setStaleRevision(true);
      setErr("Your planner updated this page while you were looking at it. Reload to see the latest version, then answer.");
      return;
    }
    setErr(r === "not_found" ? "This page has been closed by your planner." : "Could not send. Check your connection and try again.");
  };

  return (
    <main className="mx-auto max-w-5xl px-5 pb-16 pt-6">
      <header className="flex items-center justify-between">
        <span className="text-sm font-bold">
          {BRAND}
          <span className="text-sage">.</span>
          {snap?.studio && <span className="ml-2 font-normal text-muted">{snap.studio}</span>}
        </span>
        <span className="pill">Event preview</span>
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
          {current === "items" ? (
            <ItemScene space={ev.space} placements={ev.placements} items={items} seating={{ guests: ev.guests, aisle: ev.layout.aisle, tables: ev.layout }} />
          ) : current === "3d" ? (
            <VenueScene venueType={ev.venueType} guests={ev.guests} palette={theme.palette} layout={ev.layout} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shots[current]} alt={`View ${current + 1}`} className="h-full w-full object-cover" />
          )}
          {current === "3d" && (
            <div className="pointer-events-none absolute left-3 top-3 rounded-lg bg-canvas/80 px-2.5 py-1 text-xs text-muted backdrop-blur">Drag to look around</div>
          )}
          {current === "items" && (
            <div className="pointer-events-none absolute left-3 top-3 rounded-lg bg-canvas/80 px-2.5 py-1 text-xs text-muted backdrop-blur">Vendors’ items, to scale · drag to look around</div>
          )}
        </div>
        {typeof current === "number" && shots[current] && (
          <div className="mt-2 flex justify-end">
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => downloadUrl(shots[current], viewFileName(ev.couple, current + 1, "jpg"))}>
              <Download className="h-3.5 w-3.5" /> Download this view
            </button>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {shots.map((s, i) => (
            <button key={i} onClick={() => setView(i)} className={`h-14 w-20 overflow-hidden rounded-lg border-2 ${current === i ? "border-sage" : "border-line"}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
          {hasItems && (
            <button
              onClick={() => setView("items")}
              className={`h-14 rounded-lg border-2 px-4 text-sm font-semibold ${current === "items" ? "border-sage text-forest" : "border-line text-muted"}`}
            >
              Items in 3D
            </button>
          )}
          <button
            onClick={() => setView("3d")}
            className={`h-14 rounded-lg border-2 px-4 text-sm font-semibold ${current === "3d" ? "border-sage text-forest" : "border-line text-muted"}`}
          >
            Venue in 3D
          </button>
        </div>
        {themes.length > 1 && (
          <div className="mt-4">
            <div className="text-sm font-semibold">Try a colour theme</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {themes.map((th, i) => (
                <button
                  key={th.name + i}
                  onClick={() => {
                    setThemeIdx(i);
                    setView("3d");
                  }}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${i === themeIdx ? "border-sage bg-sage-soft font-semibold" : "border-line"}`}
                >
                  <Swatches colors={th.palette} className="h-4 w-4" /> {th.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="mt-2 text-xs text-muted">Preview for discussion. Final decor, sizes and placement are confirmed with your planner.</p>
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

          {placed.length > 0 && (
            <>
              <h2 className="mt-8 text-lg font-bold">Items in your event</h2>
              <p className="text-sm text-muted">Real pieces from our vendors, checked against the measured space.</p>
              <div className="mt-3 divide-y divide-line rounded-2xl border border-line">
                {placed.map((l) => {
                  const it = byId.get(l.itemId);
                  if (!it) return null;
                  return (
                    <div key={l.itemId} className="flex items-center gap-3 px-4 py-3">
                      <ItemThumb item={it} className="h-12 w-12" />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold">
                          {it.name} {l.qty > 1 && <span className="font-normal text-muted">× {l.qty}</span>}
                        </div>
                        <div className="text-xs text-muted">
                          {it.vendor} · {sizeText(it)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
        <aside className="space-y-4">
          <div className="card p-5">
            <div className="text-sm font-semibold">{theme.name}</div>
            <div className="mt-3">
              <Swatches colors={theme.palette} className="h-9 w-9" />
            </div>
          </div>
          {ev.share.showBudget && (
            <div className="card p-5">
              <div className="text-sm font-semibold">Quote</div>
              {q.lines.length > 0 && (
                <div className="mt-3 space-y-1.5 text-sm">
                  {q.lines.map((l) => (
                    <div key={l.itemId} className="flex justify-between gap-3">
                      <span className="text-ink/80">
                        {l.name} × {l.qty}
                      </span>
                      <span className="whitespace-nowrap tabular-nums">{fmtSen(l.subtotalSen)}</span>
                    </div>
                  ))}
                  {q.deliverySen > 0 && (
                    <div className="flex justify-between gap-3">
                      <span className="text-ink/80">Delivery and set-up</span>
                      <span className="whitespace-nowrap tabular-nums">{fmtSen(q.deliverySen)}</span>
                    </div>
                  )}
                  <div className="flex justify-between gap-3 border-t border-line pt-1.5 font-semibold">
                    <span>Items</span>
                    <span className="whitespace-nowrap tabular-nums">{fmtSen(q.totalSen)}</span>
                  </div>
                  {t.total - t.items > 0 && (
                    <div className="flex justify-between gap-3 text-ink/80">
                      <span>Venue, catering and other services</span>
                      <span className="whitespace-nowrap tabular-nums">{rm(t.total - t.items)}</span>
                    </div>
                  )}
                </div>
              )}
              <div className="mt-3 text-sm text-muted">Total</div>
              <div className="text-3xl font-bold tabular-nums">{rm(t.total)}</div>
              <div className="mt-1 text-xs text-muted">About {rm(t.perGuest)} per guest. Item prices are the vendors’ own; other services are estimates until confirmed.</div>
            </div>
          )}
        </aside>
      </section>

      <section className="card mt-10 p-6">
        {sent ? (
          <div className="py-4 text-center">
            <CheckCircle2 className="mx-auto h-8 w-8 text-forest" />
            <div className="mt-2 font-semibold">
              {sent === "approve"
                ? `Thank you. Your planner has been told you approve this version.`
                : `Thanks. Your planner will look at your changes.`}
            </div>
            <button className="btn-ghost mt-4" onClick={() => setSent(null)}>
              Send another response
            </button>
          </div>
        ) : (
          <>
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <MessageSquare className="h-5 w-5 text-forest" /> What do you think?
            </h2>
            <p className="mt-1 text-xs text-muted">Your answer is for the version shown on this page.</p>
            <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_2fr]">
              <div>
                <label className="label" htmlFor="nm">
                  Your name
                </label>
                <input id="nm" className="field" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Aisyah" />
              </div>
              <div>
                <label className="label" htmlFor="nt">
                  Comments
                </label>
                <textarea
                  id="nt"
                  rows={3}
                  maxLength={900}
                  className="field resize-y"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Colours, items, layout, anything you’d like changed…"
                />
              </div>
            </div>
            {themeIdx > 0 && <p className="mt-2 text-xs text-muted">Your planner will see that you chose the “{theme.name}” colour theme.</p>}
            {err && (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <p className="text-sm text-red-400">{err}</p>
                {staleRevision && (
                  <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => void loadSnapshot()}>
                    <RefreshCw className="h-3.5 w-3.5" /> Reload latest proposal
                  </button>
                )}
              </div>
            )}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button className="btn-ghost" disabled={busy || staleRevision} onClick={() => send("changes")}>
                Request changes
              </button>
              <button className="btn-primary" disabled={busy || staleRevision} onClick={() => send("approve")}>
                <CheckCircle2 className="h-4 w-4" /> Approve
              </button>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
