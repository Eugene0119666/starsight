"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, Hammer, Maximize2, RotateCcw, Trash2, X } from "lucide-react";
import { DEFAULT_QUAD, STAGE_LIMITS, WALLS, quadOk, textureSize, type Pt, type Quad, type Wall } from "@/lib/room-from-photos";
import type { Pixels } from "@/lib/room-build";
import { AssetError, addFile } from "@/lib/asset-store";
import { modelRefOf } from "@/lib/assets";
import type { Space } from "@/lib/types";

/**
 * Build the venue from wall photos, in code (lib/room-from-photos): the planner adds a photo per wall and drags its
 * four corners to where the wall meets the floor and the ceiling; the room is built at the measured size with each
 * photo straightened onto its wall, saved to Assets as a GLB, and used as the venue model. Nothing leaves the browser.
 */

interface Shot {
  src: string;
  quad: Quad;
}

const CORNERS: { label: string; floor: boolean }[] = [
  { label: "Floor, left", floor: true },
  { label: "Floor, right", floor: true },
  { label: "Ceiling, right", floor: false },
  { label: "Ceiling, left", floor: false },
];
const WHOLE: Quad = [
  [0, 1],
  [1, 1],
  [1, 0],
  [0, 0],
];
/** How far past the photo's edge a corner may go, for a wall the photo cuts off. */
const SPILL = 0.15;
const PREVIEW_PX = 360;
/** Smallest room this builds, in cm. */
const MIN_ROOM = { widthCm: 200, depthCm: 200, heightCm: 150 };

/** .btn-ghost sets its own padding and size outside the utility layer, so these need the important flag to apply. */
const SMALL_BTN = "btn-ghost px-2.5! py-1.5! text-xs!";

const clamp = (v: number) => Math.min(1 + SPILL, Math.max(-SPILL, v));

interface Draft {
  shots: Partial<Record<Wall, Shot>>;
  active: Wall;
  stage: { on: boolean; depthCm: number; heightCm: number };
}
/**
 * Photos and corners per event while the page is open, so moving between steps keeps them. The built GLB is what
 * lasts: it is saved to Assets.
 */
const drafts = new Map<string, Draft>();

export function RoomFromPhotos({ draftKey, sp, name, onBuilt, onClose }: { draftKey: string; sp: Space; name: string; onBuilt: (ref: string) => void; onClose: () => void }) {
  const [draft] = useState<Draft>(() => drafts.get(draftKey) ?? { shots: {}, active: "front", stage: { on: true, depthCm: 300, heightCm: 60 } });
  const [shots, setShots] = useState(draft.shots);
  const [active, setActive] = useState(draft.active);
  const [stage, setStage] = useState(draft.stage);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    drafts.set(draftKey, { shots, active, stage });
  }, [draftKey, shots, active, stage]);

  const shot = shots[active];
  const wall = WALLS.find((w) => w.key === active)!;
  const setQuad = (quad: Quad) => setShots((s) => (s[active] ? { ...s, [active]: { ...s[active]!, quad } } : s));
  const addPhoto = (file: File | undefined) => {
    if (!file) return;
    if (!/^image\//.test(file.type)) return setNote({ ok: false, text: "Pick a photo (JPEG, PNG or WebP)." });
    const old = shots[active]?.src;
    setShots((s) => ({ ...s, [active]: { src: URL.createObjectURL(file), quad: DEFAULT_QUAD } }));
    if (old) URL.revokeObjectURL(old);
    setNote(null);
  };
  const remove = () => {
    const old = shots[active]?.src;
    setShots((s) => {
      const next = { ...s };
      delete next[active];
      return next;
    });
    if (old) URL.revokeObjectURL(old);
  };

  const small = sp.widthCm < MIN_ROOM.widthCm || sp.depthCm < MIN_ROOM.depthCm || sp.heightCm < MIN_ROOM.heightCm;
  const count = Object.keys(shots).length;
  const build = async () => {
    const crossed = WALLS.find((w) => shots[w.key] && !quadOk(shots[w.key]!.quad));
    if (crossed) {
      setActive(crossed.key);
      return setNote({ ok: false, text: `The corners on the ${crossed.label.toLowerCase()} cross over or sit too close. Drag them back to the wall's corners.` });
    }
    setBusy(true);
    setNote(null);
    try {
      const { buildRoomGlb } = await import("@/lib/room-build");
      const glb = await buildRoomGlb({ widthCm: sp.widthCm, lengthCm: sp.depthCm, heightCm: sp.heightCm, stage: stage.on ? { depthCm: stage.depthCm, heightCm: stage.heightCm } : null }, shots);
      const title = name.trim() ? `Venue from photos: ${name.trim()}`.slice(0, 58) : "Venue from photos";
      const { asset, existed } = await addFile(new File([glb], `${title}.glb`, { type: "model/gltf-binary" }));
      onBuilt(modelRefOf(asset));
      setNote({ ok: true, text: existed ? `Nothing changed since the last build: using “${asset.name}”.` : `Built and saved to Assets as “${asset.name}”. Move a corner or change the stage and build again to update it.` });
    } catch (e) {
      setNote({ ok: false, text: e instanceof AssetError || e instanceof Error ? e.message : "The venue could not be built." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-line bg-canvas p-2 sm:p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-sm font-semibold">Build the venue from photos</div>
          <p className="text-muted">
            One photo per wall, taken standing in the hall. Mark each wall&apos;s corners and the room is built at the measured {sp.widthCm} × {sp.depthCm} × {sp.heightCm} cm with the photos on its walls. Done on this device:
            no upload, no credits.
          </p>
        </div>
        <button type="button" className="rounded-lg p-1 text-muted hover:text-ink" aria-label="Close the photo builder" onClick={onClose}>
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4" role="tablist" aria-label="Walls">
        {WALLS.map((w) => {
          const s = shots[w.key];
          return (
            <button
              key={w.key}
              type="button"
              role="tab"
              aria-selected={active === w.key}
              onClick={() => setActive(w.key)}
              className={`flex items-center gap-2 rounded-lg border p-1.5 text-left transition ${active === w.key ? "border-sage bg-sage-soft" : "border-line bg-card hover:bg-sage-soft"}`}
            >
              <span className="grid h-10 w-12 shrink-0 place-items-center overflow-hidden rounded-md bg-canvas">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {s ? <img src={s.src} alt="" className="h-full w-full object-cover" /> : <Camera className="h-4 w-4 text-muted" />}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1 font-semibold">
                  {w.label} {s && <CheckCircle2 className="h-3.5 w-3.5 text-sage" />}
                </span>
                <span className="hidden truncate text-[11px] text-muted sm:block">{s ? "Photo added" : "No photo"}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 rounded-lg border border-line bg-card p-2 sm:p-3" role="tabpanel">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>
            <b>{wall.label}</b>: {wall.hint}.
          </p>
          <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
            <button type="button" className={SMALL_BTN} onClick={() => fileRef.current?.click()}>
              <Camera className="h-3.5 w-3.5" /> {shot ? "Replace photo" : "Add photo"}
            </button>
            {shot && (
              <>
                <button type="button" className={SMALL_BTN} onClick={() => setQuad(WHOLE)} title="For a photo already cropped to the wall">
                  <Maximize2 className="h-3.5 w-3.5" /> Whole photo
                </button>
                <button type="button" className={SMALL_BTN} onClick={() => setQuad(DEFAULT_QUAD)}>
                  <RotateCcw className="h-3.5 w-3.5" /> Reset
                </button>
                <button type="button" className={SMALL_BTN} onClick={remove}>
                  <Trash2 className="h-3.5 w-3.5" /> Remove
                </button>
              </>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              addPhoto(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
        {shot ? (
          <>
            <p className="mt-2 text-muted">
              Drag the <span className="font-semibold text-amber-300">amber dots</span> to where this wall meets the floor and the <span className="font-semibold text-sky-300">blue dots</span> to where it meets
              the ceiling. A corner the photo cuts off can sit just past its edge. Arrow keys nudge a selected dot.
            </p>
            <div className="mt-2 grid gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <CornerEditor src={shot.src} quad={shot.quad} onChange={setQuad} />
              <StraightPreview src={shot.src} quad={shot.quad} widthCm={active === "front" || active === "rear" ? sp.widthCm : sp.depthCm} heightCm={sp.heightCm} />
            </div>
          </>
        ) : (
          <p className="mt-2 text-muted">No photo for this wall yet. A wall without one takes the colour of the others.</p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="flex items-center gap-2 font-semibold">
          <input type="checkbox" checked={stage.on} onChange={(e) => setStage((s) => ({ ...s, on: e.target.checked }))} /> Stage across the far wall
        </label>
        {stage.on && (
          <>
            <NumberField label="Stage depth (cm)" value={stage.depthCm} min={STAGE_LIMITS.depthMin} max={Math.round((sp.depthCm - 20) * 0.6)} onChange={(depthCm) => setStage((s) => ({ ...s, depthCm }))} />
            <NumberField label="Stage height (cm)" value={stage.heightCm} min={STAGE_LIMITS.heightMin} max={STAGE_LIMITS.heightMax} onChange={(heightCm) => setStage((s) => ({ ...s, heightCm }))} />
          </>
        )}
        <button type="button" className="btn-primary ml-auto px-4 py-2 text-xs" disabled={busy || small || count === 0} onClick={build}>
          <Hammer className="h-3.5 w-3.5" /> {busy ? "Building…" : "Build the venue"}
        </button>
      </div>
      {small && (
        <p className="mt-2 text-red-300">
          A room from photos needs at least {MIN_ROOM.widthCm / 100} m by {MIN_ROOM.depthCm / 100} m and {MIN_ROOM.heightCm / 100} m high. Change the sizes above.
        </p>
      )}
      {!small && count === 0 && <p className="mt-2 text-muted">Add at least one wall photo to build.</p>}
      {note && (
        <p className={`mt-2 ${note.ok ? "text-sage" : "text-red-300"}`} role="status">
          {note.text}
        </p>
      )}
    </div>
  );
}

function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  const commit = () => {
    const n = Math.round(Number(text));
    const v = Number.isFinite(n) && text.trim() ? Math.min(max, Math.max(min, n)) : value;
    setText(String(v));
    onChange(v);
  };
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold text-muted">{label}</span>
      <input inputMode="numeric" className="field w-28 px-2.5 py-1.5 text-xs" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
    </label>
  );
}

/** The photo with four draggable corners. */
function CornerEditor({ src, quad, onChange }: { src: string; quad: Quad; onChange: (q: Quad) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  const move = (i: number, p: Pt) => onChange(quad.map((c, k) => (k === i ? ([clamp(p[0]), clamp(p[1])] as Pt) : c)) as Quad);
  const at = (e: React.PointerEvent): Pt => {
    const r = box.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  const ok = quadOk(quad);
  return (
    <div className="grid place-items-center rounded-lg bg-canvas p-2 sm:p-5">
      <div ref={box} className="relative inline-block touch-none select-none">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="Wall photo with its corners marked" className="block h-auto max-h-[340px] w-auto max-w-full" draggable={false} />
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
          <polygon points={quad.map((p) => p.join(",")).join(" ")} fill={ok ? "rgba(132,204,22,0.16)" : "rgba(248,113,113,0.22)"} stroke={ok ? "#a3e635" : "#f87171"} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        </svg>
        {quad.map((p, i) => (
          <button
            key={i}
            type="button"
            aria-label={`${CORNERS[i].label} corner`}
            title={CORNERS[i].label}
            className={`absolute h-5 w-5 -translate-x-1/2 pointer-coarse:h-7 pointer-coarse:w-7 -translate-y-1/2 cursor-grab rounded-full border-2 border-white shadow-md outline-none focus-visible:ring-2 focus-visible:ring-white active:cursor-grabbing ${CORNERS[i].floor ? "bg-amber-400" : "bg-sky-400"}`}
            style={{ left: `${p[0] * 100}%`, top: `${p[1] * 100}%` }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = i;
            }}
            onPointerMove={(e) => drag.current === i && move(i, at(e))}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 0.02 : 0.004;
              const d: Record<string, Pt> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
              if (!d[e.key]) return;
              e.preventDefault();
              move(i, [p[0] + d[e.key][0], p[1] + d[e.key][1]]);
            }}
          />
        ))}
      </div>
    </div>
  );
}

/** The marked wall straightened, as it will look in 3D, at the wall's real shape. */
function StraightPreview({ src, quad, widthCm, heightCm }: { src: string; quad: Quad; widthCm: number; heightCm: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [px, setPx] = useState<{ src: string; px: Pixels | null; error: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    import("@/lib/room-build")
      .then((m) => m.readPixels(src, 900))
      .then(
        (p) => live && setPx({ src, px: p, error: null }),
        (e: unknown) => live && setPx({ src, px: null, error: e instanceof Error ? e.message : "This picture could not be read." }),
      );
    return () => {
      live = false;
    };
  }, [src]);
  const ready = px?.src === src ? px : null;
  const size = textureSize(Math.max(1, widthCm - 20), Math.max(1, heightCm), PREVIEW_PX);
  useEffect(() => {
    const pixels = ready?.px;
    const c = canvas.current;
    if (!pixels || !c || !quadOk(quad)) return;
    let live = true;
    // a frame later, so dragging stays smooth
    const id = requestAnimationFrame(() => {
      if (!live) return;
      import("@/lib/room-build").then((m) => {
        if (!live) return;
        const out = m.straighten(pixels, quad, size.w, size.h);
        c.width = size.w;
        c.height = size.h;
        c.getContext("2d")!.drawImage(out, 0, 0);
      });
    });
    return () => {
      live = false;
      cancelAnimationFrame(id);
    };
  }, [ready, quad, size.w, size.h]);
  return (
    <div>
      <div className="mb-1 text-[11px] font-semibold text-muted">Straightened, at the wall&apos;s real shape</div>
      {ready?.error ? (
        <p className="text-red-300">{ready.error}</p>
      ) : (
        <canvas ref={canvas} width={size.w} height={size.h} className="block h-auto w-full rounded-md border border-line bg-canvas" aria-label="The wall straightened" />
      )}
      {!quadOk(quad) && <p className="mt-1 text-red-300">The corners cross over. Drag them back to the wall&apos;s corners.</p>}
    </div>
  );
}
