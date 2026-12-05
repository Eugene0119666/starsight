"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { ArrowRight, Box, Camera, Copy, Plus, RotateCw, Trash2 } from "lucide-react";
import { FitBadge } from "@/components/FitBadge";
import { ITEM_STATUS, ItemThumb, sizeText } from "@/components/ItemThumb";
import { Segmented } from "@/components/Segmented";
import { SpacePlan } from "@/components/SpacePlan";
import type { CameraView, ItemSceneHandle } from "@/components/ItemScene";
import { checkFit, clampToSpace } from "@/lib/fit";
import { fmtSen, itemQuote } from "@/lib/quote";
import { newId } from "@/lib/seed";
import type { Item, Placement, Rotation, WeddingEvent } from "@/lib/types";
import { kitOf } from "@/lib/venue-kit";

const ROTATIONS: Rotation[] = [0, 90, 180, 270];

// three.js loads only when the planner opens the 3D view
const ItemScene = dynamic(() => import("@/components/ItemScene"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-muted">Loading 3D view…</div>,
});

type PlanView = "top" | "3d";

/** Step 3: choose vendor items for this event and place them in the space. Fit is checked in cm. */
export function ItemsStep({
  ev,
  items,
  update,
  next,
}: {
  ev: WeddingEvent;
  items: Item[];
  update: (p: Partial<WeddingEvent>) => void;
  next: () => void;
}) {
  const [selected, setSelected] = useState<string | null>(ev.placements[0]?.id ?? null);
  const [view, setView] = useState<PlanView>("top");
  const scene = useRef<ItemSceneHandle>(null);
  const capture = () => {
    const shot = scene.current?.capture();
    if (shot) update({ shots: [...ev.shots, shot].slice(-6) });
  };
  const byId = new Map(items.map((i) => [i.id, i]));
  const approved = items.filter((i) => i.status === "approved");
  const pending = items.filter((i) => i.status !== "approved");
  const q = itemQuote(ev, items);
  const notFitting = ev.placements.filter((p) => {
    const it = byId.get(p.itemId);
    return it && !checkFit(it, ev.space, p).fits;
  }).length;

  const setPlacements = (placements: Placement[]) => update({ placements });
  const patch = (id: string, p: Partial<Placement>) => setPlacements(ev.placements.map((x) => (x.id === id ? { ...x, ...p } : x)));

  const add = (it: Item) => {
    const pos = clampToSpace(it, ev.space, { xCm: 0, zCm: 0, rotationDeg: 0 });
    const p: Placement = { id: newId("pl"), itemId: it.id, qty: 1, xCm: Math.round(pos.xCm), zCm: Math.round(pos.zCm), rotationDeg: 0, tint: null };
    setPlacements([...ev.placements, p]);
    setSelected(p.id);
  };
  const duplicate = (p: Placement) => {
    const it = byId.get(p.itemId);
    const shifted = it ? clampToSpace(it, ev.space, { xCm: p.xCm + 50, zCm: p.zCm, rotationDeg: p.rotationDeg }) : { xCm: p.xCm, zCm: p.zCm };
    const copy = { ...p, id: newId("pl"), xCm: Math.round(shifted.xCm), zCm: Math.round(shifted.zCm) };
    setPlacements([...ev.placements, copy]);
    setSelected(copy.id);
  };
  const rotate = (p: Placement) => {
    const r = ROTATIONS[(ROTATIONS.indexOf(p.rotationDeg) + 1) % 4];
    const it = byId.get(p.itemId);
    const pos = it ? clampToSpace(it, ev.space, { ...p, rotationDeg: r }) : p;
    patch(p.id, { rotationDeg: r, xCm: Math.round(pos.xCm), zCm: Math.round(pos.zCm) });
  };
  /** Whole number in range; keeps the old value while the field holds something like "-" or "". */
  const int = (v: string, min: number, max: number, prev: number) => {
    const n = Math.round(Number(v));
    return v.trim() !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : prev;
  };

  const kit = kitOf(ev.space);
  const spaceName =
    ev.space.kind === "table" ? `Round table, ${ev.space.widthCm} cm across` : `${ev.space.kind === "stage" ? "Stage wall" : (kit?.name ?? "Room")}, ${ev.space.widthCm} × ${ev.space.depthCm} cm`;

  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Items and placement</h2>
          <p className="mt-0.5 text-sm text-muted">
            Vendors’ real items, checked against the space in centimetres. {spaceName}, {ev.space.heightCm} cm {ev.space.kind === "table" ? "allowed above the table" : "high"}.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="pill">{ev.placements.length} placed</span>
          {notFitting > 0 && <span className="pill border-red-400/40 text-red-300">{notFitting} do not fit</span>}
          <span className="pill">{fmtSen(q.itemsSen)} items</span>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <Segmented
              value={view}
              onChange={setView}
              options={[
                { v: "top", label: "Top view" },
                { v: "3d", label: "3D view" },
              ]}
            />
            {view === "3d" && (
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["front", "Overview"],
                    ["eye", ev.space.kind === "table" ? "Seated" : "Eye level"],
                    ["top", "From above"],
                  ] as [CameraView, string][]
                ).map(([v, label]) => (
                  <button key={v} type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => scene.current?.view(v)}>
                    {label}
                  </button>
                ))}
                <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={capture} title="Adds this view to the client page">
                  <Camera className="h-3.5 w-3.5" /> Capture for client
                </button>
              </div>
            )}
          </div>
          {view === "top" ? (
            <SpacePlan
              space={ev.space}
              placements={ev.placements}
              items={items}
              selectedId={selected}
              onSelect={setSelected}
              onMove={(id, xCm, zCm) => patch(id, { xCm, zCm })}
            />
          ) : (
            <div className="relative h-[420px] overflow-hidden rounded-2xl border border-line">
              <ItemScene
                ref={scene}
                space={ev.space}
                placements={ev.placements}
                items={items}
                selectedId={selected}
                onSelect={setSelected}
                onMove={(id, xCm, zCm) => patch(id, { xCm, zCm })}
              />
              <SelectedTag ev={ev} byId={byId} selected={selected} />
            </div>
          )}
          <p className="mt-2 text-xs text-muted">
            {view === "top"
              ? "Top view, to scale. Drag an item to move it. Each badge checks one unit of the item."
              : kit
                ? `3D, to scale. ${kit.type === "garden" ? "The dashed line on the grass is the measured area." : "The court lines are drawn at their real size (13.4 × 6.1 m)."} Drag an item to move it, drag elsewhere to look around. Each placement shows one unit.`
                : "3D, to scale, 1 m grid. Drag an item to move it, drag elsewhere to look around. Items with a Hi3D model show the real shape; the rest are stand-ins at their size. Each placement shows one unit."}
          </p>

          {ev.placements.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-line bg-sage-tint/50 p-6 text-center text-sm text-muted">Add items from the catalogue on the right.</div>
          ) : (
            <div className="mt-4 divide-y divide-line rounded-2xl border border-line">
              {ev.placements.map((p) => {
                const it = byId.get(p.itemId);
                if (!it) return null;
                const fit = checkFit(it, ev.space, p);
                return (
                  <div key={p.id} onClick={() => setSelected(p.id)} className={`grid gap-3 px-4 py-3 ${p.id === selected ? "bg-sage-tint" : ""}`}>
                    <div className="flex min-w-0 items-start gap-3">
                      <ItemThumb item={it} className="h-11 w-11" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{it.name}</div>
                        <div className="text-xs text-muted">
                          {it.vendor} · {sizeText(it)} · {fmtSen(it.priceSen)} each
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <FitBadge result={fit} />
                          {it.status !== "approved" && <span className={`text-[11px] ${ITEM_STATUS[it.status].tone}`}>{ITEM_STATUS[it.status].label}</span>}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-end gap-2 text-xs">
                      <NumField label="Qty" value={p.qty} onChange={(v) => patch(p.id, { qty: int(v, 1, 999, p.qty) })} />
                      <NumField label="Across (cm)" value={p.xCm} onChange={(v) => patch(p.id, { xCm: int(v, -10000, 10000, p.xCm) })} />
                      <NumField label="Back (cm)" value={p.zCm} onChange={(v) => patch(p.id, { zCm: int(v, -10000, 10000, p.zCm) })} />
                      <label className="flex flex-col gap-1">
                        <span className="text-muted">Tint</span>
                        <span className="flex items-center gap-1">
                          <input
                            type="color"
                            aria-label={`Tint ${it.name}`}
                            value={p.tint ?? it.colours[0] ?? "#948e82"}
                            onChange={(e) => patch(p.id, { tint: e.target.value })}
                            className="h-8 w-9 cursor-pointer rounded-md border border-line bg-canvas"
                          />
                          {p.tint && (
                            <button className="text-muted hover:text-ink" onClick={() => patch(p.id, { tint: null })}>
                              Original
                            </button>
                          )}
                        </span>
                      </label>
                      <IconBtn label={`Rotate ${it.name} (now ${p.rotationDeg}°)`} onClick={() => rotate(p)}>
                        <RotateCw className="h-4 w-4" />
                      </IconBtn>
                      <IconBtn label={`Duplicate ${it.name}`} onClick={() => duplicate(p)}>
                        <Copy className="h-4 w-4" />
                      </IconBtn>
                      <IconBtn label={`Remove ${it.name}`} onClick={() => setPlacements(ev.placements.filter((x) => x.id !== p.id))} danger>
                        <Trash2 className="h-4 w-4" />
                      </IconBtn>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <aside className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Catalogue</h3>
            <Link href="/items/new" className="inline-flex items-center gap-1 text-xs font-semibold text-forest hover:underline">
              <Plus className="h-3.5 w-3.5" /> New item from photo
            </Link>
          </div>
          <div className="divide-y divide-line rounded-2xl border border-line">
            {approved.map((it) => {
              const fit = checkFit(it, ev.space);
              return (
                <div key={it.id} className="flex items-center gap-3 px-3 py-2.5">
                  <ItemThumb item={it} className="h-10 w-10" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{it.name}</div>
                    <div className="truncate text-xs text-muted">
                      {sizeText(it)} · {fmtSen(it.priceSen)}
                    </div>
                    {!fit.fits && <div className="text-[11px] text-red-300">Will not fit this space</div>}
                  </div>
                  <button className="btn-ghost px-2.5 py-1.5" onClick={() => add(it)} aria-label={`Add ${it.name}`}>
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
            {approved.length === 0 && <div className="px-3 py-4 text-sm text-muted">No approved items yet.</div>}
          </div>
          {pending.length > 0 && (
            <div className="rounded-2xl border border-line bg-canvas px-3 py-2.5 text-xs text-muted">
              <div className="font-semibold text-ink">Not ready to place</div>
              {pending.map((it) => (
                <Link key={it.id} href={`/items/${it.id}`} className="mt-1 flex justify-between gap-2 hover:text-ink">
                  <span className="truncate">{it.name}</span>
                  <span className={ITEM_STATUS[it.status].tone}>{ITEM_STATUS[it.status].label}</span>
                </Link>
              ))}
            </div>
          )}
          <Link href="/items" className="block text-xs font-semibold text-forest hover:underline">
            Manage the catalogue →
          </Link>
        </aside>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{notFitting > 0 ? "Some items do not fit. Move, rotate or remove them before sending." : "Every placed item fits."}</p>
        <button className="btn-primary" onClick={next}>
          Continue to layout <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </section>
  );
}

/** Name and fit of the selected item, over the 3D view. */
function SelectedTag({ ev, byId, selected }: { ev: WeddingEvent; byId: Map<string, Item>; selected: string | null }) {
  const p = ev.placements.find((x) => x.id === selected);
  const it = p && byId.get(p.itemId);
  if (!p || !it) return null;
  return (
    <div className="pointer-events-none absolute left-3 top-3 flex max-w-[80%] flex-wrap items-center gap-2 rounded-lg bg-canvas/85 px-2.5 py-1.5 text-xs backdrop-blur">
      <span className="flex items-center gap-1 font-semibold">
        <Box className="h-3.5 w-3.5 text-muted" />
        {it.name}
        {p.qty > 1 ? ` ×${p.qty}` : ""}
      </span>
      <FitBadge result={checkFit(it, ev.space, p)} />
      {!it.modelUrl && <span className="text-muted">stand-in, no model yet</span>}
    </div>
  );
}

/** Shows what the planner is typing (e.g. "-") until the field loses focus, then the saved value. */
function NumField({ label, value, onChange }: { label: string; value: number; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="flex flex-col gap-1">
      <span className="text-muted">{label}</span>
      <input
        inputMode="numeric"
        className="cell w-20 border-line bg-canvas text-right text-sm"
        value={draft ?? String(value)}
        onChange={(e) => {
          setDraft(e.target.value);
          onChange(e.target.value);
        }}
        onBlur={() => setDraft(null)}
      />
    </label>
  );
}

function IconBtn({ label, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-card text-muted transition hover:text-ink ${danger ? "hover:text-red-400" : ""}`}
    >
      {children}
    </button>
  );
}
