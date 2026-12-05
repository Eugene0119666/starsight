"use client";

import { useEffect, useState } from "react";
import { Camera, CheckCircle2, PencilLine, RefreshCw, Sparkles, Trash2, X } from "lucide-react";
import { AssetError, addFile } from "@/lib/asset-store";
import { modelRefOf } from "@/lib/assets";
import { PHOTO_MAX_BYTES, PHOTO_TYPES, shrinkImage } from "@/lib/image";
import { PHOTO_DIRECTIONS, VISION_LIMITS, type PhotoDirection, type ScenePlan } from "@/lib/vision-scene";
import { piecesSummary } from "@/lib/vision-pieces";
import type { VenuePieces } from "@/lib/venue-kit";
import type { Space } from "@/lib/types";

/**
 * Build the venue with Claude vision (lib/vision-scene): the planner adds up to four photos (front, rear, left, right),
 * the server asks Claude for the venue as simple 3D parts at the measured size, and the browser saves them as a GLB in
 * Assets and uses it as the venue model. Replaces the Codex step in Jinyang's editor, which only ran on a machine
 * signed in to Codex. Each read is a paid API call on the server's key.
 *
 * As in the editor, the planner can build again from the same photos ("Read again", a fresh read), or send the last
 * answer back with a change request ("Change it") so Claude revises that venue instead of starting over. The photos,
 * notes and last answer stay in memory per event while the page is open, so closing the panel loses nothing.
 *
 * Two ways to build: "pieces" asks Claude which of the kit's coded pieces the venue has, with sizes and colours, and
 * the kit's code draws them in detail (lib/vision-pieces); "shapes" asks for simple boxes, cylinders and spheres,
 * saved as a GLB. The photos and notes are shared between the two; each keeps its own last answer.
 */
export type VisionMode = "pieces" | "shapes";

/** Long side the photos are sent at: about 1,600 image tokens for a 4:3 photo (28 × 28 px per token). */
const SEND_PX = 1280;

interface Reply {
  plan?: ScenePlan;
  pieces?: VenuePieces;
  /** Parts left out because they could not be drawn. */
  dropped?: number;
  model: string;
  usage: { input: number; output: number };
  costUsd: number | null;
}

interface Draft {
  photos: Partial<Record<PhotoDirection, string>>;
  notes: string;
  shapes: { last: ScenePlan | null; version: number };
  pieces: { last: VenuePieces | null; version: number };
}
const drafts = new Map<string, Draft>();
const emptyDraft = (): Draft => ({ photos: {}, notes: "", shapes: { last: null, version: 0 }, pieces: { last: null, version: 0 } });

/** Cut a name at a word boundary so it fits, with an ellipsis. */
function shorten(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s(,:;-]+$/, "")}…`;
}

export function SceneFromPhotos({
  draftKey,
  sp,
  name,
  mode = "shapes",
  disabledReason = null,
  onBuilt,
  onPieces,
  onClose,
}: {
  draftKey: string;
  sp: Space;
  name: string;
  mode?: VisionMode;
  /** Why reading is not possible yet (e.g. the sizes are missing), or null. */
  disabledReason?: string | null;
  onBuilt?: (ref: string) => void;
  onPieces?: (pieces: VenuePieces) => void;
  onClose?: () => void;
}) {
  const [draft] = useState<Draft>(() => drafts.get(draftKey) ?? emptyDraft());
  const [photos, setPhotos] = useState(draft.photos);
  const [notes, setNotes] = useState(draft.notes);
  const [shapes, setShapes] = useState(draft.shapes);
  const [piecesDraft, setPiecesDraft] = useState(draft.pieces);
  const { last, version } = mode === "pieces" ? piecesDraft : shapes;
  const [change, setChange] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    drafts.set(draftKey, { photos, notes, shapes, pieces: piecesDraft });
  }, [draftKey, photos, notes, shapes, piecesDraft]);

  const pick = async (dir: PhotoDirection, file: File | undefined) => {
    if (!file) return;
    if (!PHOTO_TYPES.test(file.type)) return setNote({ ok: false, text: "Use a JPEG, PNG or WebP photo." });
    if (file.size > PHOTO_MAX_BYTES) return setNote({ ok: false, text: "That photo is over 8 MB." });
    try {
      const src = await shrinkImage(file, SEND_PX, 0.85);
      setPhotos((p) => ({ ...p, [dir]: src }));
      setNote(null);
    } catch {
      setNote({ ok: false, text: "That photo could not be read." });
    }
  };

  const count = Object.keys(photos).length;

  /** A fresh read of the photos, or with `revise` the last answer sent back with the change request. */
  const build = async (revise = false) => {
    setBusy(true);
    setNote({ ok: true, text: revise ? "Claude is changing the venue. This takes about half a minute to two minutes." : "Claude is reading the photos. This takes about half a minute to two minutes." });
    try {
      const body = {
        photos: PHOTO_DIRECTIONS.filter((d) => photos[d.key]).map((d) => ({ direction: d.key, mediaType: "image/jpeg", data: photos[d.key]!.split(",")[1] ?? "" })),
        sizes: { widthCm: sp.widthCm, depthCm: sp.depthCm, heightCm: sp.heightCm },
        notes: notes.trim(),
        ...(revise && last ? { previous: last, change: change.trim() } : {}),
      };
      const res = await fetch(mode === "pieces" ? "/api/vision/pieces" : "/api/vision/scene", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => null)) as (Reply & { message?: string }) | null;
      if (!res.ok || !(mode === "pieces" ? json?.pieces : json?.plan)) throw new Error(json?.message ?? `The server answered ${res.status}.`);
      const cost = json!.costUsd === null ? "" : `, about US$${json!.costUsd.toFixed(3)}`;
      const by = `Read by ${json!.model}: ${json!.usage.input.toLocaleString()} tokens in, ${json!.usage.output.toLocaleString()} out${cost}.`;
      if (mode === "pieces") {
        const pieces = json!.pieces!;
        onPieces?.(pieces);
        setPiecesDraft({ last: pieces, version: version + 1 });
        if (revise) setChange("");
        setNote({ ok: true, text: `${revise ? "Changed" : "Built"} as ${piecesSummary(pieces)}, ${pieces.widthCm} × ${pieces.depthCm} × ${pieces.heightCm} cm. ${by}` });
        return;
      }
      if (!json?.plan) return;
      const { buildSceneGlb } = await import("@/lib/vision-scene-3d");
      const glb = await buildSceneGlb(json.plan);
      const next = version + 1;
      const tag = next > 1 ? `Venue (Claude vision) v${next}` : "Venue (Claude vision)";
      const title = name.trim() ? shorten(`${tag}: ${name.trim()}`, 58) : tag;
      const { asset } = await addFile(new File([glb], `${title}.glb`, { type: "model/gltf-binary" }));
      onBuilt?.(modelRefOf(asset));
      setShapes({ last: json.plan, version: next });
      if (revise) setChange("");
      setNote({
        ok: true,
        text: `${revise ? "Changed" : "Built"} from ${json.plan.parts.length} parts${json.dropped ? ` (${json.dropped} broken ${json.dropped === 1 ? "part" : "parts"} left out)` : ""} and saved to Assets as “${asset.name}”; earlier versions stay in Assets. ${by}`,
      });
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
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <Sparkles className="h-4 w-4 text-sage" /> {mode === "pieces" ? "Draw the venue from a photo with Claude vision" : "Build the venue with Claude vision"}
          </div>
          <p className="text-muted">
            {mode === "pieces"
              ? `Add a photo (up to four). Claude looks at it and picks the venue's pieces: stage, curtains, windows, roof trusses, court lines, lights, or for a garden the flower beds, shrubs, trees and path, with their colours. The code then draws each piece in detail at the measured ${sp.widthCm} × ${sp.depthCm} × ${sp.heightCm} cm.`
              : `Add up to four photos. Claude reads them and answers with the venue as simple 3D shapes at the measured ${sp.widthCm} × ${sp.depthCm} × ${sp.heightCm} cm, which is saved to Assets as a model.`}{" "}
            The photos go to the server and to Anthropic&apos;s API for this one read; each read is a paid call on the server&apos;s key.
          </p>
        </div>
        {onClose && (
          <button type="button" className="rounded-lg p-1 text-muted hover:text-ink" aria-label="Close Claude vision" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {PHOTO_DIRECTIONS.map((d) => {
          const src = photos[d.key];
          return (
            <div key={d.key} className="rounded-lg border border-line bg-card p-1.5">
              <label className="flex cursor-pointer items-center gap-2">
                <span className="grid h-10 w-12 shrink-0 place-items-center overflow-hidden rounded-md bg-canvas">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <Camera className="h-4 w-4 text-muted" />}
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1 font-semibold">
                    {d.label} {d.key === "front" && !src && <span className="text-[11px] font-normal text-muted">(needed)</span>} {src && <CheckCircle2 className="h-3.5 w-3.5 text-sage" />}
                  </span>
                  <span className="hidden text-[11px] text-muted sm:block">{d.hint}</span>
                </span>
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={`${d.label} photo`} disabled={busy} onChange={(e) => pick(d.key, e.target.files?.[0])} />
              </label>
              {src && (
                <button type="button" className="mt-1 flex items-center gap-1 text-[11px] text-muted hover:text-ink" disabled={busy} onClick={() => setPhotos((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== d.key)))}>
                  <Trash2 className="h-3 w-3" /> Remove
                </button>
              )}
            </div>
          );
        })}
      </div>

      <label className="mt-3 block">
        <span className="font-semibold">Notes for Claude (optional)</span>
        <textarea
          className="mt-1 w-full rounded-lg border border-line bg-card p-2"
          rows={2}
          maxLength={VISION_LIMITS.maxNotes}
          placeholder="For example: the stage is 60 cm high; keep the right side open to the garden."
          value={notes}
          disabled={busy}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <p className="text-muted">
          {mode === "pieces"
            ? "Claude only chooses the pieces and colours; the code draws them. Sizes stay the ones you measured."
            : "The shapes are simple boxes, cylinders and spheres, so the venue looks blocky, and it is Claude's reading of the photos, not a measurement."}
        </p>
        <button type="button" className={`${last ? "btn-ghost" : "btn-primary"} ml-auto px-4 py-2 text-xs`} disabled={busy || !photos.front || Boolean(disabledReason)} onClick={() => build(false)}>
          {last ? <RefreshCw className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />} {busy ? "Reading…" : last ? "Read again" : count > 1 ? `Read ${count} photos` : "Read the photo"}
        </button>
      </div>

      {last && (
        <div className="mt-3 rounded-lg border border-line bg-card p-2">
          <label className="block">
            <span className="font-semibold">Change this venue (v{version})</span>
            <span className="block text-[11px] text-muted">Claude gets its last answer back with your request and keeps the rest as it was. &ldquo;Read again&rdquo; starts over from the photos instead.</span>
            <textarea
              className="mt-1 w-full rounded-lg border border-line bg-canvas p-2"
              rows={2}
              maxLength={VISION_LIMITS.maxNotes}
              placeholder={mode === "pieces" ? "For example: windows on both sides; green stage curtains; no court lines." : "For example: the stage is on the left wall, not the front; add the two pillars by the door."}
              value={change}
              disabled={busy}
              onChange={(e) => setChange(e.target.value)}
            />
          </label>
          <div className="mt-1 flex justify-end">
            <button type="button" className="btn-primary px-4 py-2 text-xs" disabled={busy || !photos.front || !change.trim() || Boolean(disabledReason)} onClick={() => build(true)}>
              <PencilLine className="h-3.5 w-3.5" /> {busy ? "Changing…" : "Change it"}
            </button>
          </div>
        </div>
      )}
      {disabledReason && !busy && <p className="mt-2 text-muted">{disabledReason}</p>}
      {note && (
        <p className={`mt-2 ${note.ok ? "text-sage" : "text-red-300"}`} role="status">
          {note.text}
        </p>
      )}
    </div>
  );
}
