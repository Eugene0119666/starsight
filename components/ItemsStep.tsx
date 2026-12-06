"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Box, Camera, Copy, Download, MoveDown, Plus, RotateCw, Search, Trash2, Undo2, X } from "lucide-react";
import { FitBadge } from "@/components/FitBadge";
import { ItemThumb, sizeText } from "@/components/ItemThumb";
import { Segmented } from "@/components/Segmented";
import type { CameraView, ItemSceneHandle } from "@/components/ItemScene";
import { checkFit, clampToSpace, footprint } from "@/lib/fit";
import { findOverlaps, freeSpot, overlapIds, shapesFor, worstFor } from "@/lib/overlap";
import { fmtSen, itemQuote } from "@/lib/quote";
import { newId } from "@/lib/seed";
import { copyImage, downloadUrl, viewFileName } from "@/lib/view-files";
import type { Item, Placement, Rotation, WeddingEvent } from "@/lib/types";
import { defaultPlatform, planAisle } from "@/lib/platform-seating";
import { SuggestLayouts } from "@/components/SuggestLayouts";
import type { Blocked, SuggestedItem } from "@/lib/layout-suggest";
import { totals } from "@/lib/budget";
import { styleOf } from "@/lib/styles";
import { eventTypeOf } from "@/lib/event-types";
import { GLBItemForm } from "@/components/GLBItemForm";
import { createItem } from "@/lib/store";
import { layoutTableItem, seatsPerSet, tablePlacements, tableRoom } from "@/lib/table-sets";
import { kitOf } from "@/lib/venue-kit";
import { areaCentre, areaFor, clampToArea, venueModelOf, type Area, type VenueFit } from "@/lib/venue-model";

const CATALOGUE_PREVIEW_COUNT = 6;
const ROTATIONS: Rotation[] = [0, 90, 180, 270];

// three.js loads only when the planner opens the 3D view
const ItemScene = dynamic(() => import("@/components/ItemScene"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-muted">Loading 3D view…</div>,
});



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
  const venueUrl = venueModelOf(ev.space);
  const [view, setView] = useState<CameraView>("platform");
  const [autoRotate, setAutoRotate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [catalogueExpanded, setCatalogueExpanded] = useState(false);
  const [catalogueQuery, setCatalogueQuery] = useState("");
  const [captureNote, setCaptureNote] = useState("");
  const [openShot, setOpenShot] = useState<number | null>(null);
  const [undoPlacements, setUndoPlacements] = useState<Placement[] | null>(null);
  const history = useRef<Pick<WeddingEvent, "placements" | "layout" | "guests">[]>([]);
  const lastChange = useRef({ key: "", at: 0 });
  const [undoSteps, setUndoSteps] = useState(0);
  const [overlapNote, setOverlapNote] = useState<{ id: string; text: string } | null>(null);
  const [areaKey, setAreaKey] = useState<string | null>(null);
  const venue = useVenueFit(venueUrl, ev.space.widthCm);
  const fit = venue?.fit ?? null;
  /** The area new items go on, outlined in 3D. Only with a venue model. */
  const area = fit ? areaFor(fit.areas, areaKey) : null;
  const scene = useRef<ItemSceneHandle>(null);
  const platform = area ?? defaultPlatform(ev.space, kitOf(ev.space)?.type === "garden");
  const tableItem = layoutTableItem(ev.layout);
  /* table sets fill the floor around the décor already placed there, and the floor has room for so many */
  const areaKeyOf = (p: Placement) => (fit ? areaFor(fit.areas, p.area)?.key : null) ?? p.area ?? platform.key;
  const decor = shapesFor(ev.placements.map((p) => ({ ...p, area: areaKeyOf(p) })), new Map(items.map((i) => [i.id, i])))
    .filter((d) => d.area === platform.key);
  const tables = tablePlacements(ev.layout, ev.guests, platform, tableItem, decor);
  const room = tableRoom(ev.layout, platform, tableItem, decor);
  const selectedTable = tables.find((entry) => entry.id === selected);
  const capture = () => {
    try {
      const shot = scene.current?.capture();
      if (!shot || !shot.startsWith("data:image/")) {
        setCaptureNote("The 3D view is still loading. Try again when it appears.");
        return;
      }
      const shots = [...ev.shots, shot].slice(-6);
      update({ shots });
      setCaptureNote(ev.shots.length >= 6 ? "View captured for client. The oldest view was dropped (6 at most)." : "View captured for client. Tap it below to download or copy it.");
    } catch {
      setCaptureNote("Could not capture this view.");
    }
  };
  const downloadHD = () => {
    const png = scene.current?.captureHD();
    if (!png || !png.startsWith("data:image/")) return setCaptureNote("The 3D view is still loading. Try again when it appears.");
    downloadUrl(png, viewFileName(ev.couple, ev.shots.length + 1, "png").replace("-view-", "-view-hd-"));
    setCaptureNote("HD picture downloaded (twice the screen size). It is not added to the client page.");
  };
  const byId = new Map(items.map((i) => [i.id, i]));
  const query = catalogueQuery.trim().toLowerCase();
  const catalogue = items.filter((item) =>
    (item.modelUrl || item.status === "approved") &&
    (!query || `${item.name} ${item.category}`.toLowerCase().includes(query)),
  );
  const visibleCatalogue = catalogueExpanded ? catalogue : catalogue.slice(0, CATALOGUE_PREVIEW_COUNT);
  const moreItems = catalogue.length - CATALOGUE_PREVIEW_COUNT;
  const q = itemQuote(ev, items);
  const notFitting = ev.placements.filter((p) => {
    const it = byId.get(p.itemId);
    return it && !checkFit(it, ev.space, p).fits;
  }).length;

  /* Undo for the layout: a snapshot of placements, table sets and guests before each change. A drag or typing in one
     field within 1.5 s of the last change to the same thing is one step. Last 30 steps, this visit only. */
  const remember = (key: string) => {
    const now = Date.now();
    const last = lastChange.current;
    lastChange.current = { key, at: now };
    if (key !== "edit" && last.key === key && now - last.at < 1500) return;
    history.current = [...history.current.slice(-29), { placements: ev.placements, layout: ev.layout, guests: ev.guests }];
    setUndoSteps(history.current.length);
  };
  const undo = () => {
    const snap = history.current.pop();
    if (!snap) return;
    lastChange.current = { key: "", at: 0 };
    setUndoSteps(history.current.length);
    setUndoPlacements(null);
    setSelected(null);
    update(snap);
  };
  const setPlacements = (placements: Placement[], key = "edit") => {
    remember(key);
    update({ placements });
  };
  const patch = (id: string, p: Partial<Placement>, key = "edit") => setPlacements(ev.placements.map((x) => (x.id === id ? { ...x, ...p } : x)), key);

  /** Where an item can go: inside the space, and on a venue model also on its area. */
  const placeOn = (it: Item, a: Area | null, pos: Pick<Placement, "xCm" | "zCm" | "rotationDeg">) => {
    const inSpace = clampToSpace(it, ev.space, pos);
    const c = a ? clampToArea(footprint(it, pos.rotationDeg), a, inSpace) : inSpace;
    return { xCm: Math.round(c.xCm), zCm: Math.round(c.zCm) };
  };
  const changeTable = (id: string, values: Partial<Placement>, key = "edit") => {
    remember(key);
    update({ layout: { ...ev.layout, tablePlacements: tables.map((entry) => {
      const next = entry.id === id ? { ...entry, ...values } : entry;
      return { ...placeOn(tableItem, platform, next), rotationDeg: next.rotationDeg };
    }) } });
  };
  const movePlacement = (id: string, xCm: number, zCm: number) => {
    if (tables.some((entry) => entry.id === id)) changeTable(id, { xCm, zCm }, `move:${id}`);
    else patch(id, { xCm, zCm }, `move:${id}`);
  };
  const rotatePlacement = (id: string) => {
    const entry = tables.find((table) => table.id === id);
    if (entry) changeTable(id, { rotationDeg: ROTATIONS[(ROTATIONS.indexOf(entry.rotationDeg) + 1) % 4] });
    else byPlacement(rotate)(id);
  };
  const areaOf = (p: Placement) => (fit ? areaFor(fit.areas, p.area) : null);

  /* overlap check: items and table sets on the same area must not stand in each other (code only, live while dragging) */
  const withTables = new Map([...byId, [tableItem.id, tableItem]]);
  const shapes = shapesFor([...ev.placements, ...tables].map((p) => ({ ...p, area: areaKeyOf(p) })), withTables);
  const overlaps = findOverlaps(shapes);
  const overlapping = overlapIds(overlaps);
  const nameOf = (id: string) => {
    const t = tables.findIndex((entry) => entry.id === id);
    if (t >= 0) return `Table set ${t + 1}`;
    const p = ev.placements.find((x) => x.id === id);
    return (p && byId.get(p.itemId)?.name) ?? "another item";
  };
  const overlapText = (id: string) => {
    const w = worstFor(id, overlaps);
    return w ? `Overlaps ${nameOf(w.other)} by ${w.byCm} cm` : null;
  };
  /* Suggest layouts: the area in placement cm, what already stands there (table sets, décor, the aisle), the catalogue */
  const suggestArea = { key: platform.key, label: platform.label, xFrom: Math.round(platform.minX * 100), xTo: Math.round(platform.maxX * 100), zFront: Math.round(-platform.maxZ * 100), zBack: Math.round(-platform.minZ * 100) };
  const aisle = ev.layout.aisle ? planAisle(platform) : null;
  const blocked: Blocked[] = [
    ...shapes.filter((x) => x.area === platform.key).map((x) => ({ name: nameOf(x.id), kind: x.kind, xCm: x.x, zCm: x.z, w: x.w, d: x.d })),
    ...(aisle && aisle.width > 0 && aisle.length > 0
      ? [{ name: "Aisle (keep clear)", kind: "rect" as const, xCm: Math.round(aisle.center * 100), zCm: Math.round((-(platform.minZ + platform.maxZ) / 2) * 100), w: Math.round(aisle.width * 100), d: Math.round(aisle.length * 100) }]
      : []),
  ];
  const suggestCatalogue = items.filter((i) => i.status === "approved" && i.category !== "Template" && !i.category.endsWith("table set"));
  const applySuggestion = (picked: SuggestedItem[]) => {
    setUndoPlacements(ev.placements);
    const added: Placement[] = picked.map((s) => ({ id: newId("pl"), itemId: s.itemId, qty: s.qty, xCm: s.xCm, zCm: s.zCm, rotationDeg: s.rotationDeg, tint: s.tint, ...(area ? { area: area.key } : {}) }));
    setPlacements([...ev.placements, ...added]);
    setSelected(added[0]?.id ?? null);
  };
  const undoSuggestion = () => {
    if (undoPlacements) setPlacements(undoPlacements);
    setUndoPlacements(null);
  };

  /** Nudge an item or table set to the nearest spot where it overlaps nothing. */
  const moveToFreeSpot = (id: string) => {
    setOverlapNote(null);
    const shape = shapes.find((x) => x.id === id);
    if (!shape) return;
    const table = tables.find((entry) => entry.id === id);
    const p = table ?? ev.placements.find((x) => x.id === id);
    const it = table ? tableItem : p && byId.get(p.itemId);
    if (!p || !it) return;
    const on = table ? platform : areaOf(p);
    const spot = freeSpot(shape, shapes, (xCm, zCm) => placeOn(it, on, { xCm, zCm, rotationDeg: p.rotationDeg }));
    if (spot) movePlacement(id, spot.xCm, spot.zCm);
    else setOverlapNote({ id, text: `No free spot found for ${nameOf(id)}. Move or remove something nearby.` });
  };

  const add = (it: Item) => {
    const start = area ? areaCentre(area) : { xCm: 0, zCm: 0 };
    const p: Placement = { id: newId("pl"), itemId: it.id, qty: 1, ...placeOn(it, area, { ...start, rotationDeg: 0 }), rotationDeg: 0, tint: null, ...(area ? { area: area.key } : {}) };
    setPlacements([...ev.placements, p]);
    setSelected(p.id);
  };
  const duplicate = (p: Placement) => {
    const it = byId.get(p.itemId);
    const shifted = it ? placeOn(it, areaOf(p), { xCm: p.xCm + 50, zCm: p.zCm, rotationDeg: p.rotationDeg }) : { xCm: p.xCm, zCm: p.zCm };
    const copy = { ...p, id: newId("pl"), ...shifted };
    setPlacements([...ev.placements, copy]);
    setSelected(copy.id);
  };
  const rotate = (p: Placement) => {
    const r = ROTATIONS[(ROTATIONS.indexOf(p.rotationDeg) + 1) % 4];
    const it = byId.get(p.itemId);
    patch(p.id, { rotationDeg: r, ...(it ? placeOn(it, areaOf(p), { ...p, rotationDeg: r }) : {}) });
  };
  const remove = (id: string) => setPlacements(ev.placements.filter((x) => x.id !== id));
  /** One table set fewer: the guest count drops by one set's seats and the other sets keep their spots. */
  const removeTable = (id: string) => {
    const i = tables.findIndex((t) => t.id === id);
    if (i < 0) return;
    const seats = seatsPerSet(ev.layout.tableShape, ev.layout.seats);
    const rest = tables.filter((_, k) => k !== i).map(({ xCm, zCm, rotationDeg }) => ({ xCm, zCm, rotationDeg }));
    remember("edit");
    update({ guests: Math.max(0, (tables.length - 1) * seats), layout: { ...ev.layout, tablePlacements: rest } });
    setSelected(null);
  };
  /** Put the selected item on the area picked in "Place on", in its middle. */
  const moveHere = () => {
    const p = ev.placements.find((x) => x.id === selected);
    const it = p && byId.get(p.itemId);
    if (!p || !it || !area) return;
    patch(p.id, { area: area.key, ...placeOn(it, area, { ...areaCentre(area), rotationDeg: p.rotationDeg }) });
  };
  const byPlacement = (fn: (p: Placement) => void) => (id: string) => {
    const p = ev.placements.find((x) => x.id === id);
    if (p) fn(p);
  };
  /** Whole number in range; keeps the old value while the field holds something like "-" or "". */
  const int = (v: string, min: number, max: number, prev: number) => {
    const n = Math.round(Number(v));
    return v.trim() !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : prev;
  };

  const kit = kitOf(ev.space);
  const spaceName =
    ev.space.kind === "table"
      ? `Round table, ${ev.space.widthCm} cm across`
      : `${ev.space.kind === "stage" ? "Stage wall" : venueUrl ? "Venue model" : (kit?.name ?? "Room")}, ${ev.space.widthCm} × ${ev.space.depthCm} cm`;

  const undoRef = useRef(undo);
  undoRef.current = undo;
  /* Ctrl+Z / Cmd+Z undoes the last layout change, unless the planner is typing in a field. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      undoRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Design the layout</h2>
          <p className="mt-0.5 text-sm text-muted">
            {spaceName} · Drag items to move them. Drag an empty area to rotate the view.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="pill">{ev.placements.length} placed</span>
          {notFitting > 0 && <span className="pill border-red-400/40 text-red-300">{notFitting} do not fit</span>}
          {overlapping.size > 0 && <span className="pill border-red-400/40 text-red-300">{overlapping.size} overlap</span>}
          <span className="pill">{fmtSen(q.itemsSen)} items</span>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0">
          <SuggestLayouts
            couple={ev.couple}
            eventType={eventTypeOf(ev.eventType).label}
            style={styleOf(ev.style).label}
            want={ev.notes}
            palette={[...ev.palette]}
            guests={ev.guests}
            budgetRm={totals(ev, items).remaining}
            area={suggestArea}
            heightCm={ev.space.heightCm}
            blocked={blocked}
            catalogue={suggestCatalogue}
            canUndo={undoPlacements !== null}
            onApply={applySuggestion}
            onUndo={undoSuggestion}
          />
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Segmented<CameraView> value={view} onChange={(choice) => {
              setView(choice);
              scene.current?.view(choice);
            }} options={[
              { v: "platform", label: "3D floor" },
              { v: "front", label: "3D view" },
              { v: "eye", label: "Eye view" },
              { v: "top", label: "Top view" },
            ]} />
            <label className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={autoRotate} onChange={(e) => setAutoRotate(e.target.checked)} /> Auto-rotate
            </label>
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={undo} disabled={undoSteps === 0} title="Undo the last change (Ctrl+Z or Cmd+Z)" aria-keyshortcuts="Control+Z Meta+Z">
              <Undo2 className="h-3.5 w-3.5" /> Undo
            </button>
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={capture}>
              <Camera className="h-3.5 w-3.5" /> Capture view for client
            </button>
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={downloadHD}>
              <Download className="h-3.5 w-3.5" /> Download HD
            </button>
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-canvas px-3 py-2 text-sm">
            <span>{tables.length} table {tables.length === 1 ? "set" : "sets"} · {tableItem.name}</span>
            {room < tables.length && !ev.layout.tablePlacements?.length && (
              <span className="text-red-300">
                This {platform.label.toLowerCase()} fits {room} {room === 1 ? "set" : "sets"} around the décor; {tables.length - room} more need room (fewer guests, no aisle, or a bigger area).
              </span>
            )}
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={ev.layout.aisle} onChange={(e) => { remember("edit"); update({ layout: { ...ev.layout, aisle: e.target.checked } }); }} /> Aisle</label>

          </div>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold">Platform</span>
            {fit ? (
              <>
                <Segmented value={area?.key ?? ""} onChange={setAreaKey} options={fit.areas.map((a) => ({ v: a.key, label: a.label }))} />
                <button type="button" className="btn-ghost px-3 py-1.5 text-xs" disabled={!selected} onClick={moveHere}>
                  <MoveDown className="h-3.5 w-3.5" /> Move selected here
                </button>
              </>
            ) : (
              <span className={venue?.error ? "text-red-300" : "text-muted"}>{venue?.error ? "Using the estimated floor area." : venueUrl ? "Finding the main platform…" : platform.label}</span>
            )}
          </div>
          <div className="relative h-[460px] overflow-hidden rounded-2xl border border-line" role="region" aria-label="Layout 3D editor">
            <ItemScene
              ref={scene}
              space={ev.space}
              placements={[...ev.placements, ...tables]}
              items={[...items, tableItem]}
              selectedId={selected}
              onSelect={setSelected}
              onMove={movePlacement}
              platformView={view === "platform"}
              cameraView={view}
              activeArea={area?.key ?? null}
              autoRotate={autoRotate}
              seating={{ guests: ev.guests, aisle: ev.layout.aisle }}
              onRotate={rotatePlacement}
              onDuplicate={selectedTable ? undefined : byPlacement(duplicate)}
              onRemove={(id) => (tables.some((t) => t.id === id) ? removeTable(id) : remove(id))}
              flagged={overlapping}
            />
            <SelectedTag ev={ev} byId={byId} selected={selected} areaLabel={fit ? (p: Placement) => areaFor(fit.areas, p.area)?.label ?? null : null} />
          </div>
          <div role="status" aria-live="polite">
            {selected && overlapText(selected) && (
              <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-red-300">
                {nameOf(selected)}: {overlapText(selected)}.
                <button type="button" className="btn-ghost px-3 py-1 text-xs" onClick={() => moveToFreeSpot(selected)}>Move to free spot</button>
              </p>
            )}
            {overlapNote && overlapNote.id === selected && <p className="mt-2 text-sm text-muted">{overlapNote.text}</p>}
          </div>
          {captureNote && <p className="mt-2 text-sm text-muted" role="status">{captureNote}</p>}
          {ev.shots.length > 0 && (
            <div aria-label="Captured client views" className="mt-2 flex gap-2 overflow-x-auto">
              {ev.shots.map((shot, index) => (
                <button key={index} type="button" onClick={() => setOpenShot(index)} aria-label={`Open captured view ${index + 1}`} className="shrink-0 rounded border border-line hover:border-sage">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={shot} alt={`Captured view ${index + 1}`} className="h-14 w-20 rounded object-cover" />
                </button>
              ))}
            </div>
          )}
          {tables.length > 0 && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="text-xs text-muted">Edit table set
                <select className="cell ml-2" value={selectedTable?.id ?? ""} onChange={(e) => setSelected(e.target.value || null)}>
                  <option value="">Choose a set</option>
                  {tables.map((entry, i) => <option value={entry.id} key={entry.id}>Table set {i + 1}</option>)}
                </select>
              </label>
              {selectedTable && (
                <>
                  <NumField label="Table across (cm)" value={selectedTable.xCm} onChange={(v) => changeTable(selectedTable.id, { xCm: int(v, -10000, 10000, selectedTable.xCm) })} />
                  <NumField label="Table back (cm)" value={selectedTable.zCm} onChange={(v) => changeTable(selectedTable.id, { zCm: int(v, -10000, 10000, selectedTable.zCm) })} />
                  <button type="button" className="btn-ghost text-xs" onClick={() => rotatePlacement(selectedTable.id)}>Rotate table set</button>
                </>
              )}
            </div>
          )}

          {ev.placements.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-line bg-sage-tint/50 p-6 text-center text-sm text-muted">Add items from the catalogue on the right.</div>
          ) : (
            <div className="mt-4 divide-y divide-line rounded-2xl border border-line">
              {ev.placements.map((p) => {
                const it = byId.get(p.itemId);
                if (!it) return null;
                const fitRes = checkFit(it, ev.space, p);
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
                          <FitBadge result={fitRes} />
                          {overlapText(p.id) && (
                            <span className="pill border-red-400/40 text-[11px] text-red-300">{overlapText(p.id)}</span>
                          )}
                          {fit && <span className="text-[11px] text-muted">on the {areaFor(fit.areas, p.area)?.label.toLowerCase() ?? "floor"}</span>}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-end gap-2 text-xs">
                      <NumField label="Qty" value={p.qty} onChange={(v) => patch(p.id, { qty: int(v, 1, 999, p.qty) }, `qty:${p.id}`)} />
                      <NumField label="Across (cm)" value={p.xCm} onChange={(v) => patch(p.id, { xCm: int(v, -10000, 10000, p.xCm) }, `x:${p.id}`)} />
                      <NumField label="Back (cm)" value={p.zCm} onChange={(v) => patch(p.id, { zCm: int(v, -10000, 10000, p.zCm) }, `z:${p.id}`)} />
                      <label className="flex flex-col gap-1">
                        <span className="text-muted">Tint</span>
                        <span className="flex items-center gap-1">
                          <input
                            type="color"
                            aria-label={`Tint ${it.name}`}
                            value={p.tint ?? it.colours[0] ?? "#948e82"}
                            onChange={(e) => patch(p.id, { tint: e.target.value }, `tint:${p.id}`)}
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
                      <IconBtn label={`Remove ${it.name}`} onClick={() => remove(p.id)} danger>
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
            <button type="button" className="text-xs font-semibold text-forest hover:underline" aria-expanded={creating} onClick={() => setCreating(!creating)}>
              {creating ? "Close" : "Add item"}
            </button>
          </div>
          {creating && <div className="rounded-xl border border-line p-3">
            <GLBItemForm showReferences hi3dKey={`catalogue-${ev.id}`} onSave={(fields) => {
              const item = createItem({ ...fields, note: "" });
              add(item);
              setCreating(false);
            }} />
          </div>}
          <label className="relative block">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted" />
            <input type="search" aria-label="Search catalogue" className="field pl-9!" placeholder="Search decor" value={catalogueQuery} onChange={(event) => {
              setCatalogueQuery(event.target.value);
              setCatalogueExpanded(false);
            }} />
          </label>
          <div id="catalogue-items" className="divide-y divide-line rounded-2xl border border-line">
            {visibleCatalogue.map((it) => {
              const fitRes = checkFit(it, ev.space);
              return (
                <div key={it.id} className="flex items-center gap-3 px-3 py-2.5">
                  <ItemThumb item={it} className="h-10 w-10" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{it.name}</div>
                    <div className="truncate text-xs text-muted">
                      {sizeText(it)} · {fmtSen(it.priceSen)}
                    </div>
                    {!fitRes.fits && <div className="text-[11px] text-red-300">Will not fit this space</div>}
                  </div>
                  <button className="btn-ghost px-2.5 py-1.5" onClick={() => add(it)} aria-label={`Add ${it.name}`}>
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
            {catalogue.length === 0 && <div className="px-3 py-4 text-sm text-muted">{query ? "No items match your search." : "No items to place yet."}</div>}
          </div>
          {moreItems > 0 && (
            <button type="button" aria-expanded={catalogueExpanded} aria-controls="catalogue-items" className="btn-ghost w-full justify-center" onClick={() => setCatalogueExpanded((expanded) => !expanded)}>
              {catalogueExpanded ? "Show less" : `Extend (+${moreItems})`}
            </button>
          )}
          <Link href="/assets" className="block text-xs font-semibold text-forest hover:underline">
            Manage assets →
          </Link>
        </aside>
      </div>

      {openShot !== null && ev.shots[openShot] && (
        <ShotViewer
          src={ev.shots[openShot]}
          n={openShot + 1}
          couple={ev.couple}
          onClose={() => setOpenShot(null)}
          onDelete={() => {
            update({ shots: ev.shots.filter((_, i) => i !== openShot) });
            setOpenShot(null);
            setCaptureNote(`Captured view ${openShot + 1} deleted.`);
          }}
        />
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {notFitting > 0
            ? "Some items do not fit. Move, rotate or remove them before sending."
            : overlapping.size > 0
              ? `${overlapping.size} items or table sets overlap. Use Move to free spot, or move them apart before sending.`
              : "Every placed item fits, with nothing overlapping."}
        </p>
        <button type="button" className="btn-primary" onClick={next}>Continue to quote <ArrowRight className="h-4 w-4" /></button>
      </div>
    </section>
  );
}

/**
 * The venue model's fit for the items step, loaded here too so the areas are known in the top view as well. The GLB
 * is cached, so the 3D view does not download it again.
 */
function useVenueFit(url: string | null, widthCm: number): { fit: VenueFit | null; error: string | null } | null {
  const [state, setState] = useState<{ key: string; fit: VenueFit | null; error: string | null } | null>(null);
  const key = `${url}|${widthCm}`;
  useEffect(() => {
    if (!url) return;
    let live = true;
    import("@/lib/venue-load")
      .then((m) => m.loadVenueFit(url, widthCm))
      .then(
        (fit) => live && setState({ key, fit, error: null }),
        (e: unknown) => live && setState({ key, fit: null, error: e instanceof Error ? e.message : "Could not load it." }),
      );
    return () => {
      live = false;
    };
  }, [url, widthCm, key]);
  return url && state?.key === key ? state : null;
}

/** Name and fit of the selected item, over the 3D view. */
function SelectedTag({ ev, byId, selected, areaLabel }: { ev: WeddingEvent; byId: Map<string, Item>; selected: string | null; areaLabel: ((p: Placement) => string | null) | null }) {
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
      {areaLabel && <span className="text-muted">on the {areaLabel(p)?.toLowerCase() ?? "floor"}</span>}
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

/** One captured view, large, with Download, Copy and Delete. Esc or the backdrop closes it. */
function ShotViewer({ src, n, couple, onClose, onDelete }: { src: string; n: number; couple: string; onClose: () => void; onDelete: () => void }) {
  const [note, setNote] = useState("");
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const copy = async () => {
    const r = await copyImage(src);
    setNote(r === "copied" ? "Copied. Paste it into WhatsApp Web or an email." : r === "unsupported" ? "This browser cannot copy pictures. Use Download instead." : "Copy was refused by the browser. Use Download instead.");
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={`Captured view ${n}`} className="w-full max-w-3xl rounded-2xl border border-line bg-panel p-4" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Captured view {n}</h3>
          <button type="button" className="rounded-lg p-1.5 text-muted hover:text-ink" aria-label="Close" onClick={onClose}><X className="h-4 w-4" /></button>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={`Captured view ${n}`} className="max-h-[65vh] w-full rounded-xl object-contain" />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="btn-primary px-4 py-2 text-xs" onClick={() => downloadUrl(src, viewFileName(couple, n, "jpg"))}><Download className="h-3.5 w-3.5" /> Download</button>
          <button type="button" className="btn-ghost px-4 py-2 text-xs" onClick={copy}><Copy className="h-3.5 w-3.5" /> Copy image</button>
          <button type="button" className="btn-ghost ml-auto px-4 py-2 text-xs text-red-300" onClick={onDelete}><Trash2 className="h-3.5 w-3.5" /> Delete</button>
        </div>
        <p className="mt-2 min-h-5 text-xs text-muted" role="status" aria-live="polite">{note}</p>
      </div>
    </div>
  );
}
