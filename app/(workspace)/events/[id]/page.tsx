"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Box, Camera, CopyPlus, Plus, RotateCcw, TriangleAlert, Wallet, X } from "lucide-react";
import { TopBar } from "@/components/TopBar";
import { Stepper } from "@/components/Stepper";
import { fmtDate } from "@/components/EventCards";
import { ClientBrief } from "@/components/ClientBrief";
import { seatsPerSet, tableSetCount } from "@/lib/table-sets";
import { ItemsStep } from "@/components/ItemsStep";
import { PhotoVenueStep } from "@/components/PhotoVenueStep";
import { Segmented } from "@/components/Segmented";
import { duplicateEvent, eventStatus, getEvent, patchEvent, useDB, useHydrated } from "@/lib/store";
import { defaultLines, newLine, rm, totals } from "@/lib/budget";
import { checkFit } from "@/lib/fit";
import { fmtSen, itemQuote, toSen } from "@/lib/quote";
import { type BudgetLine, type Item, type LineStatus, type Step, type WeddingEvent } from "@/lib/types";

const STEPS = [
  { title: "Venue", icon: Camera },
  { title: "Layout", icon: Box },
  { title: "Quote", icon: Wallet },
];
type WorkflowStep = 1 | 2 | 3;
const workflowStep = (saved: Step): WorkflowStep => saved >= 5 ? 3 : saved >= 3 ? 2 : 1;

export default function EventWorkspace() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const db = useDB();
  const hydrated = useHydrated();
  const ev = getEvent(db, id);
  const [step, setStep] = useState<WorkflowStep>(1);
  const opened = useRef<string | null>(null);

  useEffect(() => {
    if (ev && hydrated && opened.current !== ev.id) {
      opened.current = ev.id;
      const reached = workflowStep(ev.step);
      const request = new URLSearchParams(window.location.search).get("step");
      setStep(request === "layout" && reached >= 2 ? 2 : reached);
    }
  }, [ev, hydrated]);

  if (!hydrated) return <div className="p-10 text-sm text-muted">Loading…</div>;
  if (!ev)
    return (
      <div className="p-10">
        <p className="text-muted">This event doesn’t exist in this browser.</p>
        <Link href="/events" className="btn-ghost mt-4">
          Back to events
        </Link>
      </div>
    );

  const update = (patch: Partial<WeddingEvent>) => patchEvent(ev.id, patch);
  const advance = (to: 2 | 3) => {
    const savedStep = to === 2 ? 3 : 5;
    const seats = seatsPerSet(ev.layout.tableShape);
    const guests = Math.min(Math.floor(1000 / seats), tableSetCount(ev.guests, ev.layout.tableShape)) * seats;
    update({ step: Math.max(ev.step, savedStep) as Step, ...(to === 2 ? { guests } : {}) });
    setStep(to);
  };

  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Events", href: "/events" }, { label: ev.couple || "Untitled event" }]} badge="" />
      <main className="mx-auto max-w-6xl px-6 py-6 lg:px-10">
        <Link href="/events" className="inline-flex items-center gap-1.5 text-sm font-semibold text-forest hover:underline">
          <ArrowLeft className="h-4 w-4" /> Events
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">{ev.couple || "Untitled event"}</h1>
            {step !== 1 && <p className="mt-1 text-sm text-muted">{fmtDate(ev.date)} · {ev.venueName || ev.venueType} · {ev.guests} guests</p>}
          </div>
          {step !== 1 && <div className="flex items-center gap-2">
            <button
              className="btn-ghost py-2"
              title="Start the next client from this event: same space, items and colours, no link or responses"
              onClick={() => {
                const copy = duplicateEvent(ev.id);
                if (copy) router.push(`/events/${copy.id}`);
              }}
            >
              <CopyPlus className="h-4 w-4" /> Duplicate
            </button>
            <span className="pill">{eventStatus(ev)}</span>
          </div>}
        </div>

        <div className="mt-5">
          <Stepper steps={STEPS} current={step} reached={workflowStep(ev.step)} onSelect={setStep} />
        </div>

        <div className="mt-5">
          {step === 1 && (
            <div className="space-y-5">
              <PhotoVenueStep key={ev.id} eventId={ev.id} space={ev.space} venueName={ev.venueName} canContinue={ev.step >= 3} onBuilt={(space) => update({ space })} onContinue={() => advance(2)} />
              <ClientBrief event={ev} update={update} />
            </div>
          )}
          {step === 2 && (
            <ItemsStep ev={ev} items={db.items} update={update} next={() => advance(3)} />
          )}
          {step === 3 && <BudgetStep ev={ev} items={db.items} update={update} />}
        </div>
      </main>
    </>
  );
}

type StepProps = { ev: WeddingEvent; update: (p: Partial<WeddingEvent>) => void; next: () => void };

function Panel({ title, sub, badge, children }: { title: string; sub: string; badge?: string; children: React.ReactNode }) {
  return (
    <section className="card p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">{title}</h2>
          <p className="mt-0.5 text-sm text-muted">{sub}</p>
        </div>
        {badge && <span className="pill shrink-0">{badge}</span>}
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

const numOrNull = (v: string) => {
  if (v.trim() === "") return null;
  const n = Number(v.replace(/,/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const STATUS: LineStatus[] = ["Estimate", "Quoted", "Confirmed"];

function BudgetStep({ ev, items, update }: Omit<StepProps, "next"> & { items: Item[] }) {
  const t = totals(ev, items);
  const setLine = (id: string, p: Partial<BudgetLine>) => update({ lines: ev.lines.map((l) => (l.id === id ? { ...l, ...p } : l)) });

  useEffect(() => {
    if (ev.lines.length === 0) update({ lines: defaultLines(ev) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const over = t.remaining !== null && t.remaining < 0;
  const seg = (v: number) => (t.total > 0 ? `${(v / Math.max(t.total, ev.budget ?? 0)) * 100}%` : "0%");

  return (
    <div className="space-y-5">
      <Panel title="Quote summary" sub="Includes the items in your layout, delivery and other event costs.">
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat label="Total" value={rm(t.total)} />
          <Stat label="Client budget" value={rm(ev.budget)} />
          <Stat label={over ? "Over budget" : "Remaining"} value={rm(t.remaining === null ? null : Math.abs(t.remaining))} tone={over ? "bad" : "ok"} />
          <Stat label="Per guest" value={rm(t.perGuest)} />
        </div>

        <div className="mt-4">
          <div className="flex h-2.5 overflow-hidden rounded-full bg-line">
            <span className="bg-sage" style={{ width: seg(t.confirmed) }} />
            <span className="bg-sage/55" style={{ width: seg(t.quoted) }} />
            <span className="bg-ink/25" style={{ width: seg(t.estimate) }} />
          </div>
          <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted">
            <Legend c="bg-sage" label={`Confirmed ${rm(t.confirmed)}`} />
            <Legend c="bg-sage/55" label={`Quoted ${rm(t.quoted)}`} />
            <Legend c="bg-ink/25" label={`Estimate ${rm(t.estimate)}`} />
            {t.usage !== null && <span className="ml-auto">{Math.round(t.usage * 100)}% of budget</span>}
          </div>
        </div>

      </Panel>

      <ItemQuotePanel ev={ev} items={items} update={update} />

      <Panel title="Budget & vendors" sub="Update the estimated costs as you receive vendor quotes.">
        <div className="mt-5 overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-sage-tint text-left text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">Category</th>
                <th className="px-3 py-2 font-semibold">Item</th>
                <th className="px-3 py-2 font-semibold">Vendor</th>
                <th className="px-3 py-2 text-right font-semibold">Qty</th>
                <th className="px-3 py-2 text-right font-semibold">Unit (RM)</th>
                <th className="px-3 py-2 text-right font-semibold">Subtotal</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {ev.lines.map((l) => (
                <tr key={l.id} className="border-t border-line">
                  <td className="px-3 py-1.5">
                    <input className="cell w-24" value={l.category} onChange={(e) => setLine(l.id, { category: e.target.value })} />
                  </td>
                  <td className="px-3 py-1.5">
                    <input className="cell w-44" value={l.item} placeholder="Item" onChange={(e) => setLine(l.id, { item: e.target.value })} />
                  </td>
                  <td className="px-3 py-1.5">
                    <input className="cell w-36" value={l.vendor} placeholder="Add vendor" onChange={(e) => setLine(l.id, { vendor: e.target.value })} />
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    <input className="cell w-16 text-right" inputMode="numeric" value={l.qty} onChange={(e) => setLine(l.id, { qty: numOrNull(e.target.value) ?? 0 })} />
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    <input className="cell w-20 text-right" inputMode="decimal" value={l.unitCost} onChange={(e) => setLine(l.id, { unitCost: numOrNull(e.target.value) ?? 0 })} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right font-semibold tabular-nums">{rm(l.qty * l.unitCost)}</td>
                  <td className="px-3 py-1.5">
                    <select
                      className={`cell w-28 font-semibold ${l.status === "Confirmed" ? "text-forest" : l.status === "Quoted" ? "text-ink" : "text-muted"}`}
                      value={l.status}
                      onChange={(e) => setLine(l.id, { status: e.target.value as LineStatus })}
                    >
                      {STATUS.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                  <td className="pr-3">
                    <button className="text-muted hover:text-red-400" aria-label="Remove line" onClick={() => update({ lines: ev.lines.filter((x) => x.id !== l.id) })}>
                      <X className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn-ghost py-2" onClick={() => update({ lines: [...ev.lines, newLine()] })}>
            <Plus className="h-4 w-4" /> Add line
          </button>
          <button className="btn-ghost py-2" onClick={() => update({ lines: defaultLines(ev) })}>
            <RotateCcw className="h-4 w-4" /> Reset to estimate
          </button>
        </div>
      </Panel>

    </div>
  );
}

/** Vendor items with their own prices. Change quantities in Layout. */
function ItemQuotePanel({ ev, items, update }: Omit<StepProps, "next"> & { items: Item[] }) {
  const q = itemQuote(ev, items);
  const byId = new Map(items.map((i) => [i.id, i]));
  const notFitting = ev.placements.filter((p) => {
    const it = byId.get(p.itemId);
    return it && !checkFit(it, ev.space, p).fits;
  }).length;

  return (
    <Panel title="Items from vendors" sub="Prices from each vendor’s catalogue, quantities from the Items step. Totals are worked out in sen, so they do not drift." badge={`${q.lines.length} items`}>
      {q.lines.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line bg-sage-tint/50 p-5 text-center text-sm text-muted">No vendor items placed yet. Add them in the Items step.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-sage-tint text-left text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">Item</th>
                <th className="px-3 py-2 font-semibold">Vendor</th>
                <th className="px-3 py-2 text-right font-semibold">Qty</th>
                <th className="px-3 py-2 text-right font-semibold">Unit</th>
                <th className="px-3 py-2 text-right font-semibold">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {q.lines.map((l) => (
                <tr key={l.itemId} className="border-t border-line">
                  <td className="px-3 py-2">
                    {l.name} <span className="text-xs text-muted">({l.priceUnit === "rent" ? "rent" : "buy"})</span>
                  </td>
                  <td className="px-3 py-2 text-muted">{l.vendor}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{l.qty}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtSen(l.unitSen)}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmtSen(l.subtotalSen)}</td>
                </tr>
              ))}
              <tr className="border-t border-line">
                <td className="px-3 py-2" colSpan={4}>
                  <label className="flex items-center gap-3">
                    <span>Delivery and set-up</span>
                    <MoneyField sen={ev.deliverySen} onChange={(sen) => update({ deliverySen: sen })} label="Delivery and set-up fee in RM" />
                  </label>
                </td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmtSen(q.deliverySen)}</td>
              </tr>
              <tr className="border-t border-line bg-sage-tint">
                <td className="px-3 py-2 font-semibold" colSpan={4}>
                  Items total
                </td>
                <td className="px-3 py-2 text-right text-base font-bold tabular-nums">{fmtSen(q.totalSen)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {notFitting > 0 && (
        <p className="mt-3 flex items-center gap-2 text-sm text-red-300">
          <TriangleAlert className="h-4 w-4 shrink-0" /> {notFitting} placed {notFitting === 1 ? "item does" : "items do"} not fit the space. Fix it in the Items step before sending.
        </p>
      )}
      {q.lines.length > 0 && <p className="mt-3 text-xs text-muted">If a line in the budget below covers the same thing as an item here, remove it so it is not counted twice.</p>}
    </Panel>
  );
}

/** RM input that stores integer sen. Keeps the typed text (e.g. "80.") until the field loses focus. */
function MoneyField({ sen, onChange, label }: { sen: number; onChange: (sen: number) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-1 text-muted">
      RM
      <input
        aria-label={label}
        inputMode="decimal"
        className="cell w-24 border-line bg-canvas text-right text-ink"
        value={draft ?? (sen ? String(sen / 100) : "")}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = numOrNull(e.target.value);
          if (n !== null || e.target.value.trim() === "") onChange(Math.min(toSen(n ?? 0), 100_000_00));
        }}
        onBlur={() => setDraft(null)}
      />
    </span>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "ok" | "bad" }) {
  return (
    <div className="rounded-xl bg-sage-tint px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-0.5 text-xl font-bold tabular-nums ${tone === "bad" ? "text-red-400" : ""}`}>{value}</div>
    </div>
  );
}

function Legend({ c, label }: { c: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-2 w-2 rounded-full ${c}`} /> {label}
    </span>
  );
}
