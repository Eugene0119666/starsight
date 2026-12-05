"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Box, ChevronLeft, ChevronRight, Film, ImagePlus, Loader2, Sparkles, Wand2, X } from "lucide-react";
import { Hi3dCallError, hi3d, pendingFor, referencesForHi3d, setPending, type Hi3dQuote } from "@/lib/hi3d/client";
import { MAX_REFERENCES, REFERENCE_VIEWS, decorPrompt } from "@/lib/hi3d/core";
import { itemFacts, type PromptKind } from "@/lib/hi3d/prompt";
import { addFile, renameAsset } from "@/lib/asset-store";
import { PHOTO_MAX_BYTES, PHOTO_TYPES, shrinkImage } from "@/lib/image";
import { modelRefOf, type Asset } from "@/lib/assets";
import { captureFrame, suggestFrames } from "@/lib/video-frames";
import type { Item, Space } from "@/lib/types";

/** A picture Hi3D works from: the item photo, a picked photo, or a frame from a video (suggested or picked by hand). */
interface Picture {
  id: string;
  src: string;
  from: "photo" | "upload" | "suggested" | "frame";
}

let pictureSeq = 0;
const pictureId = () => `pic-${++pictureSeq}`;

type View =
  | { s: "checking" }
  | { s: "unavailable"; message: string; toAssets: boolean }
  | { s: "idle" }
  | { s: "writing" }
  | { s: "quoting" }
  | { s: "quoted"; q: Hi3dQuote }
  | { s: "starting"; q: Hi3dQuote }
  | { s: "making"; taskId: string; credits: number; progress: number | null }
  | { s: "fetching" }
  | { s: "done"; name: string }
  | { s: "failed"; message: string };

/** What the model is of: an item (its model goes to vendor review) or the event's venue. */
export interface Hi3dSubject {
  /** Key for a model still being made, kept across reloads: the item id, or "venue:" and the event id. */
  key: string;
  kind: PromptKind;
  name: string;
  photo: string | null;
  /** Facts for Claude: size, colours, kind. */
  facts: string;
  /** Sent instead of Claude's description when Claude is off or fails. */
  template: string;
}

/** The venue of an event: Claude is told the measured size, and the template asks for the same open-backed cutaway. */
export function venueSubject(eventId: string, name: string, sp: Space): Hi3dSubject {
  const m = (cm: number) => +(cm / 100).toFixed(2);
  const size = `${m(sp.widthCm)} × ${m(sp.depthCm)} m and ${m(sp.heightCm)} m high`;
  return {
    key: `venue:${eventId}`,
    kind: "venue",
    name: name.trim() || "Venue",
    photo: null,
    facts: `event venue measured ${size} (width × length × height)`,
    template: `Reconstruct the visible venue, about ${size}, as a single open-backed cutaway: its floor and markings, walls, openings, roof or ceiling and fixed features such as a stage, as the pictures show them. Keep the camera-facing side open for an interior view. Preserve relative placement and empty floor; add nothing that is not visible.`,
  };
}

export const itemSubject = (item: Item): Hi3dSubject => ({ key: item.id, kind: "item", name: item.name, photo: item.photo ?? null, facts: itemFacts(item), template: decorPrompt(item) });

/** The description sent to Hi3D: Claude's, or the décor template when Claude could not write one (why says so). */
interface Written {
  text: string;
  by: string | null;
  costUsd: number | null;
  why: string | null;
}

/**
 * "Make 3D model" on an item page, and "Make with Hi3D" for the venue: a free price from Hi3D, a confirm that shows the
 * credits, then the model is made, shrunk for phones, added to Assets and set as the item's or the venue's model. An
 * item's model then goes to the vendor's check as with any new model; a venue model is scaled to the measured width.
 *
 * Hi3D works from up to four pictures (front, back, left, right), which can be photos or frames from a short video
 * of the item, picked for sharpness and for showing different sides (from Jinyang's scene editor), and a description
 * that Claude writes after reading the pictures (lib/hi3d/prompt). Nobody types or edits it; it is shown with the price.
 * When Claude is off or fails, the décor template filled in from the item is sent instead.
 */
export function Hi3dMakeModel({ subject, onModel }: { subject: Hi3dSubject; onModel: (modelRef: string, asset: Asset) => void }) {
  const what = subject.kind === "venue" ? "venue" : "item";
  const [view, setView] = useState<View>({ s: "checking" });
  const [pictures, setPictures] = useState<Picture[]>(() => (subject.photo ? [{ id: pictureId(), src: subject.photo, from: "photo" }] : []));
  const [written, setWritten] = useState<Written | null>(null);
  const [video, setVideo] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const videoFileRef = useRef<HTMLInputElement>(null);
  const videoEl = useRef<HTMLVideoElement>(null);
  /** Bumped when another video is picked, so a suggestion for the old one is dropped. */
  const videoGen = useRef(0);
  /** Bumped when the page closes, so a loop started before then stops (React runs effects twice in development). */
  const gen = useRef(0);
  const onModelRef = useRef(onModel);
  onModelRef.current = onModel;

  const problem = (e: unknown) => {
    const err = e instanceof Hi3dCallError ? e : new Hi3dCallError(e instanceof Error ? e.message : "Something went wrong.", "server");
    if (["off", "key", "not_connected"].includes(err.code)) setView({ s: "unavailable", message: err.code === "not_connected" ? "Connect Hi3D in settings first." : err.message, toAssets: true });
    else setView({ s: "failed", message: err.message });
  };

  /** Ask Hi3D how the model is going until it is done, then bring it into the asset library. */
  const follow = async (taskId: string, credits: number) => {
    const g = gen.current;
    const live = () => gen.current === g;
    setView({ s: "making", taskId, credits, progress: null });
    for (;;) {
      const t = await hi3d.task(taskId);
      if (!live()) return;
      if (t.state === "failed") {
        setPending(subject.key, null);
        return setView({ s: "failed", message: `Hi3D could not make this model${t.message ? `: ${t.message}` : "."} Check the credits in your Hi3D account.` });
      }
      if (t.state === "done") break;
      setView({ s: "making", taskId, credits, progress: t.progress });
      await new Promise((r) => setTimeout(r, t.nextPollSec * 1000));
      if (!live()) return;
    }
    setView({ s: "fetching" });
    const blob = await hi3d.model(taskId);
    const { asset } = await addFile(new File([blob], `${subject.name}.glb`, { type: "model/gltf-binary" }));
    const name = `${subject.name} (Hi3D)`.slice(0, 60);
    await renameAsset(asset.id, name);
    setPending(subject.key, null);
    onModelRef.current(modelRefOf(asset), { ...asset, name });
    if (!live()) return;
    setView({ s: "done", name });
  };

  useEffect(() => {
    const g = ++gen.current;
    const p = pendingFor(subject.key);
    if (p) follow(p.taskId, p.credits).catch(problem);
    else
      hi3d
        .status()
        .then((st) => gen.current === g && setView(st.connected ? { s: "idle" } : { s: "unavailable", message: "Connect Hi3D in settings first.", toAssets: true }))
        .catch(problem);
    return () => {
      gen.current++;
    };
  }, [subject.key]);

  useEffect(() => () => void (video && URL.revokeObjectURL(video)), [video]);

  const addPhotos = async (files: FileList | null) => {
    setNote(null);
    const list = [...(files ?? [])];
    if (list.some((f) => !PHOTO_TYPES.test(f.type) || f.size > PHOTO_MAX_BYTES)) return setNote("Pick PNG, JPG or WebP photos under 8 MB.");
    const room = MAX_REFERENCES - pictures.length;
    if (list.length > room) setNote(`Hi3D takes ${MAX_REFERENCES} pictures; the first ${Math.max(0, room)} were added.`);
    const added = await Promise.all(list.slice(0, Math.max(0, room)).map(async (f) => ({ id: pictureId(), src: await shrinkImage(f, 1600, 0.9), from: "upload" as const })));
    setPictures((p) => [...p, ...added].slice(0, MAX_REFERENCES));
  };

  /** Fill the free places with frames picked from the video, in place of frames suggested before. */
  const suggest = async () => {
    if (!video || suggesting) return;
    const kept = pictures.filter((p) => p.from !== "suggested");
    const slots = MAX_REFERENCES - kept.length;
    if (!slots) return setNote(`There are already ${MAX_REFERENCES} pictures. Remove one to add frames from the video.`);
    const g = ++videoGen.current;
    setSuggesting(true);
    setNote("Comparing sharpness and views across the video…");
    try {
      const frames = await suggestFrames(video, slots, () => videoGen.current !== g);
      if (videoGen.current !== g) return;
      setPictures((p) => [...p.filter((x) => x.from !== "suggested"), ...frames.map((f) => ({ id: pictureId(), src: f.dataUrl, from: "suggested" as const }))].slice(0, MAX_REFERENCES));
      setNote("Check the frames: front, back, left and right, in that order. Remove or move any, or add the frame on screen.");
    } catch (e) {
      if (videoGen.current === g) setNote(`${e instanceof Error ? e.message : "Could not read the video."} You can still add the frame on screen.`);
    } finally {
      if (videoGen.current === g) setSuggesting(false);
    }
  };

  const addFrame = () => {
    const v = videoEl.current;
    if (!v || !v.videoWidth) return;
    if (pictures.length >= MAX_REFERENCES) return setNote(`There are already ${MAX_REFERENCES} pictures. Remove one first.`);
    setPictures((p) => [...p, { id: pictureId(), src: captureFrame(v), from: "frame" }]);
  };

  const move = (i: number, by: -1 | 1) =>
    setPictures((p) => {
      const j = i + by;
      if (j < 0 || j >= p.length) return p;
      const next = [...p];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const getQuote = async () => {
    if (!pictures.length) return;
    setView({ s: "writing" });
    try {
      const refs = await referencesForHi3d(pictures.map((p) => p.src));
      let w: Written;
      try {
        const r = await hi3d.prompt({ kind: subject.kind, references: refs, name: subject.name, facts: subject.facts });
        w = { text: r.prompt, by: r.model, costUsd: r.costUsd, why: null };
      } catch (e) {
        // the admin key and the connection are checked again by the price call, which says what is wrong
        w = { text: subject.template, by: null, costUsd: null, why: e instanceof Error ? e.message : "Claude could not write the description." };
      }
      setWritten(w);
      setView({ s: "quoting" });
      setView({ s: "quoted", q: await hi3d.quote(refs, w.text) });
    } catch (e) {
      problem(e);
    }
  };

  const confirm = async (q: Hi3dQuote) => {
    setView({ s: "starting", q });
    try {
      const { taskId, credits } = await hi3d.generate(q.quoteId);
      setPending(subject.key, { taskId, credits, startedAt: Date.now() });
      await follow(taskId, credits);
    } catch (e) {
      problem(e);
    }
  };

  return (
    <section className="card p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Sparkles className="h-4 w-4 text-forest" /> Make 3D model with Hi3D
      </h2>
      <p className="mt-0.5 text-xs text-muted">From up to {MAX_REFERENCES} pictures of the {what}. You see the price in credits before anything is spent.</p>

      {view.s === "checking" && <p className="mt-3 text-sm text-muted">Checking Hi3D…</p>}

      {view.s === "unavailable" && (
        <p className="mt-3 text-sm text-muted">
          {view.message}{" "}
          {view.toAssets && (
            <Link href="/assets/hi3d" className="font-semibold text-forest hover:underline">
              Open Hi3D settings
            </Link>
          )}
        </p>
      )}

      {(view.s === "idle" || view.s === "failed" || view.s === "unavailable") && (
        <div className="mt-3 space-y-3">
          {view.s === "failed" && <p className="text-sm text-red-400">{view.message}</p>}
          {pendingFor(subject.key) ? (
            <button
              type="button"
              className="btn-primary w-full justify-center"
              onClick={() => {
                const p = pendingFor(subject.key);
                if (p) follow(p.taskId, p.credits).catch(problem);
              }}
            >
              Check on the model again
            </button>
          ) : (
            <>
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-semibold">
                    Pictures ({pictures.length} of {MAX_REFERENCES})
                  </span>
                  <span className="text-muted">Front, back, left, right</span>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {pictures.map((p, i) => (
                    <figure key={p.id} className="relative overflow-hidden rounded-lg border border-line bg-canvas">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.src} alt={`${REFERENCE_VIEWS[i]} view`} className="aspect-square w-full object-cover" />
                      <figcaption className="flex items-center justify-between gap-0.5 px-1 py-0.5 text-[10px]">
                        <button type="button" className="text-muted hover:text-ink disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move the ${REFERENCE_VIEWS[i]} picture earlier`}>
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <span title={p.from === "suggested" ? "Suggested from the video" : p.from === "frame" ? "Frame from the video" : p.from === "photo" ? `The ${what} photo` : "Added photo"}>
                          {REFERENCE_VIEWS[i]}
                          {p.from === "suggested" ? " ✦" : ""}
                        </span>
                        <button type="button" className="text-muted hover:text-ink disabled:opacity-30" disabled={i === pictures.length - 1} onClick={() => move(i, 1)} aria-label={`Move the ${REFERENCE_VIEWS[i]} picture later`}>
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </figcaption>
                      <button
                        type="button"
                        className="absolute right-1 top-1 rounded-md bg-canvas/80 p-0.5 text-muted hover:text-red-400"
                        onClick={() => setPictures((x) => x.filter((y) => y.id !== p.id))}
                        aria-label={`Remove the ${REFERENCE_VIEWS[i]} picture`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </figure>
                  ))}
                  {pictures.length < MAX_REFERENCES && (
                    <button
                      type="button"
                      className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line text-[11px] text-muted hover:border-sage/50 hover:text-forest"
                      onClick={() => fileRef.current?.click()}
                    >
                      <ImagePlus className="h-4 w-4" /> Add photos
                    </button>
                  )}
                </div>
                <input ref={fileRef} type="file" multiple accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void addPhotos(e.target.files).finally(() => (e.target.value = ""))} />
              </div>

              <div className="rounded-lg border border-line p-2.5">
                {video ? (
                  <>
                    <video ref={videoEl} src={video} controls muted playsInline className="max-h-48 w-full rounded-md bg-black" />
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" disabled={suggesting} onClick={() => void suggest()}>
                        {suggesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />} Pick frames for me
                      </button>
                      <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" onClick={addFrame}>
                        Add the frame on screen
                      </button>
                      <button type="button" className="text-xs text-muted hover:text-ink" onClick={() => videoFileRef.current?.click()}>
                        Another video
                      </button>
                    </div>
                  </>
                ) : (
                  <button type="button" className="flex items-center gap-1.5 text-xs text-muted hover:text-forest" onClick={() => videoFileRef.current?.click()}>
                    <Film className="h-3.5 w-3.5" /> Pick frames from a video of the {what} ({subject.kind === "venue" ? "turn slowly from the front" : "walk around it"}, MP4)
                  </button>
                )}
                <input
                  ref={videoFileRef}
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f) return;
                    videoGen.current++;
                    setSuggesting(false);
                    setNote("The video stays in this browser; only the frames you keep are sent to Hi3D.");
                    setVideo(URL.createObjectURL(f));
                  }}
                />
              </div>
              {note && <p className="text-xs text-muted">{note}</p>}

              <p className="text-xs text-muted">Claude reads the pictures and writes the description for Hi3D. You see it with the price, before anything is spent.</p>

              {pictures.length ? (
                <button type="button" className="btn-primary w-full justify-center" disabled={view.s === "unavailable"} onClick={() => void getQuote()}>
                  Get the price (free)
                </button>
              ) : (
                <p className="text-sm text-muted">Add a photo of the {what}, or frames from a video, first.</p>
              )}
            </>
          )}
        </div>
      )}

      {view.s === "writing" && (
        <p className="mt-3 flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Claude is reading {pictures.length === 1 ? "the picture" : `${pictures.length} pictures`} and writing the description…
        </p>
      )}

      {view.s === "quoting" && (
        <p className="mt-3 flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Sending {pictures.length === 1 ? "the picture" : `${pictures.length} pictures`} and asking Hi3D for a price…
        </p>
      )}

      {(view.s === "quoted" || view.s === "starting") && <Quote q={view.q} written={written} busy={view.s === "starting"} onConfirm={() => void confirm(view.q)} onCancel={() => setView({ s: "idle" })} />}

      {view.s === "making" && (
        <div className="mt-3">
          <p className="flex items-center gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" /> Hi3D is making the model{view.progress !== null ? ` (${view.progress}%)` : ""}…
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
            <div className="h-full rounded-full bg-forest transition-all" style={{ width: `${Math.max(5, view.progress ?? 5)}%` }} />
          </div>
          <p className="mt-2 text-xs text-muted">Usually a few minutes. {view.credits} credits spent. You can leave this page: it carries on when you come back.</p>
        </div>
      )}

      {view.s === "fetching" && (
        <p className="mt-3 flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Downloading and shrinking the model for phones…
        </p>
      )}

      {view.s === "done" && (
        <p className="mt-3 flex items-start gap-2 text-sm text-emerald-300">
          <Box className="mt-0.5 h-4 w-4 shrink-0" /> Added “{view.name}” to Assets and selected it as the {what}’s model.{subject.kind === "venue" ? " It is scaled to the measured width." : ""}
        </p>
      )}
    </section>
  );
}

function Quote({ q, written, busy, onConfirm, onCancel }: { q: Hi3dQuote; written: Written | null; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const overCap = q.credits > q.maxCredits;
  const short = q.balance !== null && q.balance < q.credits;
  return (
    <div className="mt-3 rounded-xl border border-line p-3">
      <p className="text-sm">
        This model costs <strong>{q.credits} credits</strong>
        {q.balance !== null && <span className="text-muted"> · you have {q.balance}</span>}.
      </p>
      <p className="mt-1 text-xs text-muted">Hi3D v3.0, textured, private. Credits are not returned if you do not like the result.</p>
      {written && (
        <div className="mt-2 rounded-lg bg-canvas p-2 text-xs">
          <p className="font-semibold">{written.by ? `Description Claude wrote for Hi3D (${written.by}${written.costUsd !== null ? `, about US$${written.costUsd.toFixed(3)}` : ""})` : "Description sent to Hi3D (template)"}</p>
          <p className="mt-1 text-muted">{written.text}</p>
          {written.why && <p className="mt-1 text-amber-300">Claude could not write it: {written.why}</p>}
        </div>
      )}
      {overCap && <p className="mt-2 text-xs text-red-400">Above this app’s {q.maxCredits}-credit limit, so it cannot be made from here.</p>}
      {short && !overCap && <p className="mt-2 text-xs text-red-400">Not enough credits. Top up on hi3d.ai, then get a new price.</p>}
      <div className="mt-3 flex gap-2">
        <button type="button" className="btn-primary flex-1 justify-center" disabled={busy || overCap || short} onClick={onConfirm}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Make it for {q.credits} credits
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
