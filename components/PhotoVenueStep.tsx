"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { Check } from "lucide-react";
import { SceneFromPhotos } from "@/components/SceneFromPhotos";
import Link from "next/link";
import type { Item, Layout, Placement, Space } from "@/lib/types";
import { kitOf, piecesSpace } from "@/lib/venue-kit";
import { DRAWN_NOTE, drawnItemFields, objectsToPlacements, PHOTO_PREFIX, type ObjectsResult } from "@/lib/venue-objects";
import { createItem, deleteItem, useDB } from "@/lib/store";
import { addFile, deleteAsset, setVenuePrice, useAssets } from "@/lib/asset-store";
import { assetIdOf, NAME_MAX } from "@/lib/assets";
import { venueModelOf } from "@/lib/venue-model";

const Preview = dynamic(() => import("@/components/ItemScene"), { ssr: false });

const dimensions = [
  { key: "depthCm", label: "Length (m)", min: 2 },
  { key: "widthCm", label: "Width (m)", min: 2 },
  { key: "heightCm", label: "Height (m)", min: 1.5 },
] as const;
type Sizes = Record<(typeof dimensions)[number]["key"], string>;
const MAX_M = 100;

/** What is wrong with the typed sizes, in words, or null when all three are usable. */
export function sizeProblem(s: Sizes): string | null {
  if (dimensions.every(({ key }) => !s[key].trim())) return "Enter the length, width and height first.";
  for (const { key, label, min } of dimensions) {
    const name = label.replace(" (m)", "");
    const raw = s[key].trim();
    const n = Number(raw);
    if (!raw) return `Enter the ${name.toLowerCase()} too.`;
    if (!Number.isFinite(n)) return `${name} must be a number of metres.`;
    if (n < min) return `${name} must be at least ${min} m.`;
    if (n > MAX_M) return `${name} must be ${MAX_M} m or less (you typed ${raw} m).`;
  }
  return null;
}

/**
 * Step 1 of Jinyang's event flow: the venue from photos. The planner types the measured sizes and adds a front photo
 * (and back, left and right if they have them); Claude vision reads the photos (components/SceneFromPhotos), picks the
 * venue's coded pieces and colours, and the kit's code draws them (lib/vision-pieces). The planner can change it in
 * words ("Change it") or read the photos again. Detailed pieces is the only venue build planners see (Eugene, 6 Dec):
 * Simple shapes and the Hi3D venue model are no longer offered here; Hi3D stays for vendor items in Assets. An event
 * that already has a model venue still shows it until the photos are read.
 */
export function PhotoVenueStep({ eventId, space, venueName, canContinue, items, placements, guests, layout, onBuilt, onObjects, onContinue }: {
  eventId: string;
  space: Space;
  venueName: string;
  canContinue: boolean;
  /** The planner's catalogue, for turning the décor seen in the photos into items. */
  items: Item[];
  /** The event's placements; the ones made from the photos show in the preview. */
  placements: Placement[];
  /** Guest count and layout, so the preview shows the table sets Layout will place. */
  guests: number;
  layout: Layout;
  onBuilt: (space: Space) => void;
  /** Décor seen in the photos, as placements that replace the ones from the last read. */
  onObjects: (r: ObjectsResult) => void;
  onContinue: () => void;
}) {
  const model = venueModelOf(space);
  const kit = kitOf(space);
  const built = Boolean(model || kit);
  const [sizes, setSizes] = useState<Sizes>(() => ({
    depthCm: built || canContinue ? String(space.depthCm / 100) : "",
    widthCm: built || canContinue ? String(space.widthCm / 100) : "",
    heightCm: built || canContinue ? String(space.heightCm / 100) : "",
  }));
  const valid = (s: Sizes) => sizeProblem(s) === null;
  const cm = (s: Sizes) => ({ widthCm: Math.round(Number(s.widthCm) * 100), depthCm: Math.round(Number(s.depthCm) * 100), heightCm: Math.round(Number(s.heightCm) * 100) });
  const complete = valid(sizes);
  const [seenNote, setSeenNote] = useState<Pick<ObjectsResult, "added" | "missing" | "drawn" | "tablesSeen"> | null>(null);
  const [savedNote, setSavedNote] = useState("");
  const db = useDB();
  const library = useAssets();
  const copyName = `Venue · ${venueName.trim() || "event " + eventId}`.slice(0, NAME_MAX);

  /** Nothing else (another event's venue or an item) uses this uploaded model. */
  const unused = (id: string, events = db.events) =>
    !events.some((e) => e.id !== eventId && e.space.venueModel && assetIdOf(e.space.venueModel) === id) && !db.items.some((i) => i.modelUrl && assetIdOf(i.modelUrl) === id);

  /**
   * The drawn venue is saved to Assets as a venue (RM 0) under one name per event, so another event can use it. The
   * copy from an earlier read, and the model venue this read replaced, are deleted when nothing else uses them.
   */
  const saveCopy = async (next: Space, replaced: string | null) => {
    setSavedNote("Saving the venue to Assets…");
    try {
      const { buildVenueGlb } = await import("@/lib/venue-glb");
      const glb = await buildVenueGlb(next);
      const { asset } = await addFile(new File([glb], `${copyName}.glb`, { type: "model/gltf-binary" }));
      await setVenuePrice(asset.id, 0);
      const stale = library.uploads.filter((a) => a.kind === "model" && a.id !== asset.id && (a.name === copyName || a.id === assetIdOf(replaced)) && unused(a.id));
      for (const a of stale) await deleteAsset(a.id).catch(() => {});
      setSavedNote(`Saved to Assets as "${asset.name}"${stale.length ? `; ${stale.length} older ${stale.length === 1 ? "copy" : "copies"} removed` : ""}.`);
    } catch (cause) {
      setSavedNote(`Not saved to Assets: ${cause instanceof Error ? cause.message : "the venue could not be exported."} The venue is still on this event.`);
    }
  };
  const fromPhotos = placements.filter((p) => p.id.startsWith(PHOTO_PREFIX));
  const typed: Space = complete ? { ...space, kind: "room", ...cm(sizes) } : space;

  /** Sizes apply as they are typed, to the venue already built too, so the preview and the fit check follow them. */
  const setSize = (key: keyof Sizes, value: string) => {
    const next = { ...sizes, [key]: value };
    setSizes(next);
    if (!valid(next) || !built) return;
    const c = cm(next);
    onBuilt({ ...space, kind: "room", ...c, pieces: space.pieces ? { ...space.pieces, ...c } : space.pieces });
  };

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Build your 3D venue</h2>
          <p className="mt-1 text-sm text-muted">Front photo and dimensions are required. StarSight AI reads the photos and the venue is drawn at your sizes.</p>
        </div>
        {built && <span className="inline-flex items-center gap-1.5 rounded-lg bg-sage-tint px-2.5 py-1.5 text-xs font-semibold text-forest"><Check className="h-3.5 w-3.5" /> Venue ready</span>}
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3">
        {dimensions.map(({ key, label, min }) => (
          <label className="block min-w-0" key={key}>
            <span className="label">{label}</span>
            <input className="field" type="number" min={min} max={MAX_M} step="0.01" value={sizes[key]} onChange={(event) => setSize(key, event.target.value)} required />
          </label>
        ))}
      </div>
      <p className="mt-4 text-xs text-muted">StarSight AI picks the stage, curtains, windows, ceiling, lights and colours, then draws them in detail.</p>
      <SceneFromPhotos
        draftKey={eventId}
        sp={typed}
        name={venueName}
        mode="pieces"
        disabledReason={sizeProblem(sizes)}
        onPieces={(p) => {
          const next = piecesSpace(p);
          const replaced = venueModelOf(space);
          onBuilt(next);
          void saveCopy(next, replaced);
          setSizes({ depthCm: String(p.depthCm / 100), widthCm: String(p.widthCm / 100), heightCm: String(p.heightCm / 100) });
          // A change in words keeps the décor the planner already moved, unless the read saw different décor.
          const seen = p.objects ?? [];
          if (JSON.stringify(seen) === JSON.stringify(space.pieces?.objects ?? [])) return;
          // what the catalogue lacks is drawn as a stand-in item, reusing the one drawn on an earlier read
          const made = new Map<string, Item>();
          const draw = (name: string) => {
            const fields = drawnItemFields(name);
            const key = fields.name.toLowerCase();
            const known = made.get(key) ?? items.find((i) => i.note === DRAWN_NOTE && i.name.toLowerCase() === key);
            const it = known ?? createItem(fields);
            made.set(key, it);
            return it;
          };
          const r = objectsToPlacements(seen, items, next, draw);
          onObjects(r);
          setSeenNote(seen.length ? r : null);
          // stand-ins drawn on an earlier read that no event uses any more go too
          const used = new Set([...db.events.filter((e) => e.id !== eventId).flatMap((e) => e.placements.map((pl) => pl.itemId)), ...r.placements.map((pl) => pl.itemId)]);
          for (const it of items) if (it.note === DRAWN_NOTE && !used.has(it.id)) deleteItem(it.id);
        }}
      />
      {built && (
        <div className="relative mt-5 h-[420px] overflow-hidden rounded-2xl border border-line" aria-label="3D venue preview" role="region">
          <Preview space={space} placements={fromPhotos} items={items} seating={{ guests, aisle: layout.aisle, tables: layout }} />
        </div>
      )}
      {seenNote && (seenNote.added.length > 0 || seenNote.missing.length > 0 || seenNote.drawn.length > 0 || seenNote.tablesSeen > 0) && (
        <div className="mt-3 rounded-xl border border-line bg-canvas px-4 py-3 text-sm" role="status">
          {seenNote.added.length > 0 && <p><span className="font-semibold">Added to Layout from the photos:</span> {seenNote.added.join(", ")}. Move or remove them in Layout; they count in the quote.</p>}
          {seenNote.tablesSeen > 0 && <p className={seenNote.added.length ? "mt-1" : ""}>About {seenNote.tablesSeen} tables in the photos. Table sets follow the guest count in Layout.</p>}
          {seenNote.drawn.length > 0 && (
            <p className="mt-1">
              <span className="font-semibold">Drawn as plain shapes (not in your catalogue yet):</span> {seenNote.drawn.join(", ")}. They are in
              Assets at RM 0. <Link href="/assets/new" className="font-semibold text-forest underline">Make the real ones from photos</Link> and add the vendor&apos;s price.
            </p>
          )}
          {seenNote.missing.length > 0 && (
            <p className="mt-1 text-muted">
              Not in your catalogue yet: {seenNote.missing.join(", ")}. <Link href="/assets/new" className="font-semibold text-forest underline">Make it from photos</Link>
            </p>
          )}
        </div>
      )}
      {savedNote && <p className="mt-2 text-xs text-muted" role="status">{savedNote}</p>}
      {kit && <p className="mt-2 text-xs text-muted">{kit.about} {kit.sizeNote}</p>}
      {(built || canContinue) && <button type="button" className="btn-primary mt-4" onClick={onContinue}>Continue to layout</button>}
    </section>
  );
}
