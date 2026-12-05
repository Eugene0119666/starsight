"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Box, ChevronLeft, ChevronRight, Film, ImagePlus, Loader2, Sparkles, TriangleAlert, Wand2, X } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { Hi3dCallError, hi3d, referencesForHi3d, type Hi3dQuote } from "@/lib/hi3d/client";
import { MAX_REFERENCES, REFERENCE_VIEWS, decorPrompt } from "@/lib/hi3d/core";
import { itemFacts, type PromptKind } from "@/lib/hi3d/prompt";
import { addFile, renameAsset } from "@/lib/asset-store";
import { PHOTO_MAX_BYTES, PHOTO_TYPES, shrinkImage } from "@/lib/image";
import { modelRefOf, type Asset } from "@/lib/assets";
import { captureFrame, suggestFrames } from "@/lib/video-frames";
import type { CreditSummary } from "@/lib/auth/types";
import type { Item, Space } from "@/lib/types";

interface Picture {
  id: string;
  src: string;
  from: "photo" | "upload" | "suggested" | "frame";
}

let pictureSeq = 0;
const pictureId = () => `pic-${++pictureSeq}`;

type View =
  | { s: "checking" }
  | { s: "unavailable"; message: string }
  | { s: "idle" }
  | { s: "writing" }
  | { s: "quoting" }
  | { s: "quoted"; q: Hi3dQuote }
  | { s: "starting"; q: Hi3dQuote }
  | { s: "making"; taskId: string; credits: number; progress: number | null }
  | { s: "ambiguous"; jobId: string; credits: number; message: string }
  | { s: "fetching" }
  | { s: "done"; name: string }
  | { s: "failed"; message: string };

/** What the model is of: an item (its model goes to vendor review) or the event's venue. */
export interface Hi3dSubject {
  /** The item id, or "venue:" and the event id. Server jobs are matched to it, so a run resumes across reloads. */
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
 * "Make 3D model" on an item page, and "Make with Hi3D" for a venue:
 * - Claude reads the pictures and writes the description sent to Hi3D (lib/hi3d/prompt); nobody types or edits it.
 *   When Claude is off or fails, the décor template is sent instead.
 * - Fetches Hi3D's live free quote bound to the signed-in planner.
 * - Shows the live price, per-job cap, and the planner's own StarSight available quota (never provider balance).
 * - Requires explicit user confirmation before atomically reserving internal credits and submitting once.
 * - Resumes active jobs from the server (`/api/hi3d/jobs`) across reloads and devices.
 */
export function Hi3dMakeModel({ subject, onModel }: { subject: Hi3dSubject; onModel: (modelRef: string, asset: Asset) => void }) {
  const what = subject.kind === "venue" ? "venue" : "item";
  const { user, credits: authCredits, refreshCredits } = useAuth();
  const [view, setView] = useState<View>({ s: "checking" });
  const [userCredits, setUserCredits] = useState<CreditSummary>(authCredits);
  const [pictures, setPictures] = useState<Picture[]>(() => (subject.photo ? [{ id: pictureId(), src: subject.photo, from: "photo" }] : []));
  const [written, setWritten] = useState<Written | null>(null);
  const [video, setVideo] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const videoFileRef = useRef<HTMLInputElement>(null);
  const videoEl = useRef<HTMLVideoElement>(null);
  const videoGen = useRef(0);
  const gen = useRef(0);
  const onModelRef = useRef(onModel);
  onModelRef.current = onModel;

  useEffect(() => {
    setUserCredits(authCredits);
  }, [authCredits]);

  const problem = (e: unknown) => {
    const err = e instanceof Hi3dCallError ? e : new Hi3dCallError(e instanceof Error ? e.message : "Something went wrong.", "server");
    if (err.code === "ambiguous") {
      setView({ s: "ambiguous", jobId: "", credits: 0, message: err.message });
      void refreshCredits();
      return;
    }
    if (["off", "not_connected"].includes(err.code)) {
      setView({
        s: "unavailable",
        message:
          user.role === "admin"
            ? "Hi3D is not connected yet. Connect it in the admin console under Connections."
            : "Hi3D is not connected right now. Ask an admin to connect the demo Hi3D account.",
      });
    } else {
      setView({ s: "failed", message: err.message });
      void refreshCredits();
    }
  };

  /** Poll an accepted task belonging to the signed-in user, then store the shrunk private model in Assets. */
  const follow = async (taskId: string, credits: number) => {
    const g = gen.current;
    const live = () => gen.current === g;
    setView({ s: "making", taskId, credits, progress: null });
    for (;;) {
      const t = await hi3d.task(taskId);
      if (!live()) return;
      if (t.userCredits) setUserCredits(t.userCredits);
      if (t.state === "failed") {
        void refreshCredits();
        const extra = t.refunded ? " Your StarSight credits were automatically refunded." : " If Hi3D refunded this run, an admin can reconcile it.";
        return setView({ s: "failed", message: `Hi3D could not make this model${t.message ? `: ${t.message}` : "."}${extra}` });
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
    onModelRef.current(modelRefOf(asset), { ...asset, name });
    void refreshCredits();
    if (!live()) return;
    setView({ s: "done", name });
  };

  useEffect(() => {
    const g = ++gen.current;
    Promise.all([hi3d.status(), hi3d.myJobs()])
      .then(([st, { jobs }]) => {
        if (gen.current !== g) return;
        setUserCredits(st.userCredits);
        const activeJob = jobs.find((j) => j.itemId === subject.key && j.providerStatus === "running" && j.providerTaskId);
        if (activeJob?.providerTaskId) {
          void follow(activeJob.providerTaskId, activeJob.creditsQuoted).catch(problem);
          return;
        }
        const ambiguousJob = jobs.find((j) => j.itemId === subject.key && j.providerStatus === "ambiguous" && j.creditState === "reserved");
        if (ambiguousJob) {
          setView({
            s: "ambiguous",
            jobId: ambiguousJob.id,
            credits: ambiguousJob.creditsReserved,
            message: `A previous submission for this ${what} did not receive a clear provider confirmation. Its credits remain reserved until an admin reconciles it.`,
          });
          return;
        }
        if (!st.connected) {
          setView({
            s: "unavailable",
            message:
              user.role === "admin"
                ? "Hi3D is not connected yet. Connect it in the admin console under Connections."
                : "Hi3D is not connected right now. Ask an admin to connect the demo Hi3D account.",
          });
        } else {
          setView({ s: "idle" });
        }
      })
      .catch(problem);
    return () => {
      gen.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject.key, user.role]);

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
        // the connection is checked again by the price call, which says what is wrong
        w = { text: subject.template, by: null, costUsd: null, why: e instanceof Error ? e.message : "Claude could not write the description." };
      }
      setWritten(w);
      setView({ s: "quoting" });
      const q = await hi3d.quote(refs, w.text, { itemId: subject.key, itemName: subject.name });
      setUserCredits(q.userCredits);
      setView({ s: "quoted", q });
    } catch (e) {
      problem(e);
    }
  };

  const confirm = async (q: Hi3dQuote) => {
    setView({ s: "starting", q });
    try {
      const started = await hi3d.generate(q.quoteId);
      setUserCredits(started.userCredits);
      void refreshCredits();
      await follow(started.taskId, started.credits);
    } catch (e) {
      problem(e);
    }
  };

  return (
    <section className="card p-5">
      <div className="flex items-start justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="h-4 w-4 text-forest" /> Make 3D model with Hi3D
        </h2>
        <Link href="/credits" className="text-[11px] font-semibold text-forest hover:underline">
          {userCredits.available} credits left
        </Link>
      </div>
      <p className="mt-0.5 text-xs text-muted">
        From up to {MAX_REFERENCES} pictures of the {what}. Live price from Hi3D is checked against your internal StarSight demo quota before anything is reserved.
      </p>

      {view.s === "checking" && <p className="mt-3 text-sm text-muted">Checking Hi3D…</p>}

      {view.s === "unavailable" && (
        <p className="mt-3 text-sm text-muted">
          {view.message}{" "}
          {user.role === "admin" && (
            <Link href="/admin/hi3d" className="font-semibold text-forest hover:underline">
              Open Admin Hi3D
            </Link>
          )}
        </p>
      )}

      {view.s === "ambiguous" && (
        <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100">
          <div className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <div>
              <div className="font-semibold">Pending admin reconciliation</div>
              <p className="mt-1 leading-relaxed text-amber-100/85">{view.message}</p>
              <Link href="/credits" className="mt-2 inline-block font-semibold text-forest hover:underline">
                View your credit & job history
              </Link>
            </div>
          </div>
        </div>
      )}

      {(view.s === "idle" || view.s === "failed" || view.s === "unavailable") && (
        <div className="mt-3 space-y-3">
          {view.s === "failed" && <p className="text-sm text-red-400">{view.message}</p>}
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
                    <button
                      type="button"
                      className="text-muted hover:text-ink disabled:opacity-30"
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                      aria-label={`Move the ${REFERENCE_VIEWS[i]} picture earlier`}
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span title={p.from === "suggested" ? "Suggested from the video" : p.from === "frame" ? "Frame from the video" : p.from === "photo" ? `The ${what} photo` : "Added photo"}>
                      {REFERENCE_VIEWS[i]}
                      {p.from === "suggested" ? " ✦" : ""}
                    </span>
                    <button
                      type="button"
                      className="text-muted hover:text-ink disabled:opacity-30"
                      disabled={i === pictures.length - 1}
                      onClick={() => move(i, 1)}
                      aria-label={`Move the ${REFERENCE_VIEWS[i]} picture later`}
                    >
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

          <p className="text-xs text-muted">Claude reads the pictures and writes the description for Hi3D. You see it with the price, before anything is reserved.</p>

          {pictures.length ? (
            <button type="button" className="btn-primary w-full justify-center" disabled={view.s === "unavailable"} onClick={() => void getQuote()}>
              Get live price (free)
            </button>
          ) : (
            <p className="text-sm text-muted">Add a photo of the {what}, or frames from a video, first.</p>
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
          <Loader2 className="h-4 w-4 animate-spin" /> Sending {pictures.length === 1 ? "the picture" : `${pictures.length} pictures`} and requesting a live quote from Hi3D…
        </p>
      )}

      {(view.s === "quoted" || view.s === "starting") && (
        <Quote q={view.q} written={written} busy={view.s === "starting"} onConfirm={() => void confirm(view.q)} onCancel={() => setView({ s: "idle" })} />
      )}

      {view.s === "making" && (
        <div className="mt-3">
          <p className="flex items-center gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" /> Hi3D is making the model{view.progress !== null ? ` (${view.progress}%)` : ""}…
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
            <div className="h-full rounded-full bg-forest transition-all" style={{ width: `${Math.max(5, view.progress ?? 5)}%` }} />
          </div>
          <p className="mt-2 text-xs text-muted">
            Usually a few minutes. {view.credits} internal StarSight credits settled. You can leave this page or switch devices and resume later.
          </p>
        </div>
      )}

      {view.s === "fetching" && (
        <p className="mt-3 flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Downloading and shrinking the model into your private assets…
        </p>
      )}

      {view.s === "done" && (
        <p className="mt-3 flex items-start gap-2 text-sm text-emerald-300">
          <Box className="mt-0.5 h-4 w-4 shrink-0" /> Added “{view.name}” to your private Assets and selected it as the {what}’s model.{subject.kind === "venue" ? " It is scaled to the measured width." : ""}
        </p>
      )}
    </section>
  );
}

function Quote({ q, written, busy, onConfirm, onCancel }: { q: Hi3dQuote; written: Written | null; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const overCap = q.credits > q.maxCredits;
  const short = q.userCredits.available < q.credits;
  return (
    <div className="mt-3 rounded-xl border border-line p-3">
      <p className="text-sm">
        Live Hi3D quote: <strong>{q.credits} credits</strong>
        <span className="text-muted"> · your available quota: {q.userCredits.available}</span>.
      </p>
      <p className="mt-1 text-xs text-muted">
        Hi3D v3.0, textured, private. Credits are reserved from your internal StarSight demo quota before submitting and settled once Hi3D accepts the job.
      </p>
      {written && (
        <div className="mt-2 rounded-lg bg-canvas p-2 text-xs">
          <p className="font-semibold">{written.by ? `Description Claude wrote for Hi3D (${written.by}${written.costUsd !== null ? `, about US$${written.costUsd.toFixed(3)}` : ""})` : "Description sent to Hi3D (template)"}</p>
          <p className="mt-1 text-muted">{written.text}</p>
          {written.why && <p className="mt-1 text-amber-300">Claude could not write it: {written.why}</p>}
        </div>
      )}
      {overCap && <p className="mt-2 text-xs text-red-400">Above this app’s {q.maxCredits}-credit per-job cap, so it cannot be started from here.</p>}
      {short && !overCap && (
        <p className="mt-2 text-xs text-red-400">
          Not enough StarSight credits available (need {q.credits}, have {q.userCredits.available}). Ask an admin to grant a demo budget.
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <button type="button" className="btn-primary flex-1 justify-center" disabled={busy || overCap || short} onClick={onConfirm}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Confirm & make for {q.credits} credits
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
