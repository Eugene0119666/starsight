"use client";

import { useState } from "react";
import { Check, RotateCcw, Sparkles, Undo2 } from "lucide-react";
import { fmtSen } from "@/lib/quote";
import type { Blocked, CatalogueEntry, LayoutOption, SuggestedItem } from "@/lib/layout-suggest";
import type { Item } from "@/lib/types";

/**
 * Suggest layouts (Layout step): StarSight AI proposes three ways to dress one area from the planner's own catalogue.
 * Code has already checked every piece on the server; nothing reaches the 3D view until the planner taps Apply.
 */
export function SuggestLayouts({
  couple, eventType, style, want, palette, guests, budgetRm, area, heightCm, blocked, catalogue, canUndo, onApply, onUndo,
}: {
  couple: string;
  /** "Wedding", "Birthday"…, from step 1. */
  eventType: string;
  style: string;
  /** What the customer wants, from step 1. */
  want: string;
  palette: string[];
  guests: number;
  /** Budget left in RM, used as the starting décor budget (empty when nothing is left or no budget is set). */
  budgetRm: number | null;
  area: { key: string; label: string; xFrom: number; xTo: number; zFront: number; zBack: number };
  heightCm: number;
  blocked: Blocked[];
  catalogue: Item[];
  canUndo: boolean;
  onApply: (items: SuggestedItem[], title: string) => void;
  onUndo: () => void;
}) {
  const types = [...new Set(catalogue.map((i) => i.category))].sort();
  const [ticked, setTicked] = useState<string[]>([]);
  const [budget, setBudget] = useState(budgetRm && budgetRm > 0 ? String(Math.floor(budgetRm)) : "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<LayoutOption[]>([]);
  const [applied, setApplied] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const byId = new Map(catalogue.map((i) => [i.id, i]));

  const ask = async (again: boolean) => {
    setBusy(true);
    setError(null);
    setApplied(null);
    const entries: CatalogueEntry[] = catalogue.slice(0, 80).map((i) => ({ id: i.id, name: i.name, category: i.category, widthCm: i.widthCm, depthCm: i.depthCm, heightCm: i.heightCm, priceSen: i.priceSen, colours: i.colours.slice(0, 4) }));
    const budgetSen = budget.trim() && Number.isFinite(Number(budget)) ? Math.round(Number(budget) * 100) : null;
    try {
      const res = await fetch("/api/layout/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brief: { couple, eventType, style, want, palette, guests, budgetSen, types: ticked, note },
          area: { ...area, heightCm },
          blocked,
          catalogue: entries,
          previousTitles: again ? options.map((o) => o.title) : [],
        }),
      });
      const data = (await res.json().catch(() => null)) as { options?: LayoutOption[]; message?: string } | null;
      if (!res.ok || !data?.options) throw new Error(data?.message ?? `The ideas could not be made (${res.status}).`);
      setOptions(data.options);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The ideas could not be made. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <section className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-canvas px-4 py-3" aria-label="Suggest layouts">
        <p className="flex items-center gap-2 text-sm"><Sparkles className="h-4 w-4 text-sage" /> <span className="font-semibold">Suggest layouts</span> <span className="text-xs text-muted">Three ideas from your catalogue, checked for fit and budget. Free.</span></p>
        <div className="flex gap-2">
          {canUndo && <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={onUndo}><Undo2 className="h-3.5 w-3.5" /> Undo last apply</button>}
          <button type="button" className="btn-primary px-3 py-1.5 text-xs" onClick={() => setOpen(true)}>Open</button>
        </div>
      </section>
    );
  }

  return (
    <section className="mb-3 rounded-2xl border border-line bg-canvas p-4" aria-label="Suggest layouts">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="h-4 w-4 text-sage" /> Suggest layouts</h3>
          <p className="mt-0.5 text-xs text-muted">
            StarSight AI picks props from your catalogue and places them on the {area.label.toLowerCase()}. Every piece is checked for fit, overlaps and budget before you see it. Free.
          </p>
        </div>
        <div className="flex gap-2">
          {canUndo && (
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => { onUndo(); setApplied(null); }}>
              <Undo2 className="h-3.5 w-3.5" /> Undo last apply
            </button>
          )}
          <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setOpen(false)}>Close</button>
        </div>
      </div>

      <fieldset className="mt-3">
        <legend className="text-xs font-semibold">Prop types <span className="font-normal text-muted">(none ticked = any)</span></legend>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {types.map((t) => {
            const on = ticked.includes(t);
            return (
              <button key={t} type="button" aria-pressed={on} onClick={() => setTicked(on ? ticked.filter((x) => x !== t) : [...ticked, t])}
                className={`rounded-full border px-3 py-1.5 text-xs ${on ? "border-sage bg-sage-tint text-ink" : "border-line text-muted hover:text-ink"}`}>
                {t}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="mt-3 grid gap-2 sm:grid-cols-[140px_1fr_auto] sm:items-end">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted">Décor budget (RM)</span>
          <input className="field" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="No limit" />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-muted">Note (optional)</span>
          <input className="field" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="For example: more florals, no balloons" />
        </label>
        <button type="button" className="btn-primary px-4 py-2 text-xs" disabled={busy || !catalogue.length} onClick={() => ask(options.length > 0)}>
          {options.length ? <RotateCcw className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
          {busy ? "Thinking… (about 15 s)" : options.length ? "Try again" : "Suggest layouts"}
        </button>
      </div>
      <div role="status" aria-live="polite" className="text-xs">
        {error && <p className="mt-2 text-red-300">{error}</p>}
        {applied && <p className="mt-2 text-muted">“{applied}” applied. Drag, turn or delete the pieces as usual, or Undo.</p>}
      </div>

      {options.length > 0 && (
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          {options.map((o) => (
            <article key={o.title} className="flex flex-col rounded-xl border border-line bg-panel p-3">
              <h4 className="text-sm font-semibold">{o.title}</h4>
              <p className="mt-1 text-xs text-muted">{o.idea}</p>
              <ul className="mt-2 flex-1 space-y-1 text-xs">
                {o.items.map((it, i) => (
                  <li key={i}>
                    <span className="font-medium">{byId.get(it.itemId)?.name ?? it.itemId}</span>
                    {it.qty > 1 && <span className="text-muted"> × {it.qty}</span>}
                    <span className="block text-muted">{it.reason}</span>
                  </li>
                ))}
              </ul>
              {o.notes.length > 0 && <p className="mt-2 text-[11px] text-muted">Checked: {o.notes.join(" ")}</p>}
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{fmtSen(o.totalSen)}</span>
                <button type="button" className="btn-primary px-3 py-1.5 text-xs" onClick={() => { onApply(o.items, o.title); setApplied(o.title); }}>
                  <Check className="h-3.5 w-3.5" /> Apply
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
