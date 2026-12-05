"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Box, ImagePlus, Loader2, Sparkles } from "lucide-react";
import { Hi3dCallError, hi3d, pendingFor, photoForHi3d, setPending, type Hi3dQuote } from "@/lib/hi3d/client";
import { addFile, renameAsset } from "@/lib/asset-store";
import { PHOTO_MAX_BYTES, PHOTO_TYPES } from "@/lib/image";
import { modelRefOf } from "@/lib/assets";
import type { Item } from "@/lib/types";

type View =
  | { s: "checking" }
  | { s: "unavailable"; message: string; toAssets: boolean }
  | { s: "idle" }
  | { s: "quoting" }
  | { s: "quoted"; q: Hi3dQuote }
  | { s: "starting"; q: Hi3dQuote }
  | { s: "making"; taskId: string; credits: number; progress: number | null }
  | { s: "fetching" }
  | { s: "done"; name: string }
  | { s: "failed"; message: string };

/**
 * "Make 3D model" on an item page: a free price from Hi3D, a confirm that shows the credits, then the model is made,
 * shrunk for phones, added to Assets and set as the item's model. The vendor then checks it as with any new model.
 */
export function Hi3dMakeModel({ item, onModel }: { item: Item; onModel: (modelRef: string) => void }) {
  const [view, setView] = useState<View>({ s: "checking" });
  const [sharper, setSharper] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** Bumped when the page closes, so a loop started before then stops (React runs effects twice in development). */
  const gen = useRef(0);
  const onModelRef = useRef(onModel);
  onModelRef.current = onModel;

  const problem = (e: unknown) => {
    const err = e instanceof Hi3dCallError ? e : new Hi3dCallError(e instanceof Error ? e.message : "Something went wrong.", "server");
    if (["off", "key", "not_connected"].includes(err.code)) setView({ s: "unavailable", message: err.code === "not_connected" ? "Connect Hi3D on the Assets page first." : err.message, toAssets: true });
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
        setPending(item.id, null);
        return setView({ s: "failed", message: `Hi3D could not make this model${t.message ? `: ${t.message}` : "."} Check the credits in your Hi3D account.` });
      }
      if (t.state === "done") break;
      setView({ s: "making", taskId, credits, progress: t.progress });
      await new Promise((r) => setTimeout(r, t.nextPollSec * 1000));
      if (!live()) return;
    }
    setView({ s: "fetching" });
    const blob = await hi3d.model(taskId);
    const { asset } = await addFile(new File([blob], `${item.name}.glb`, { type: "model/gltf-binary" }));
    const name = `${item.name} (Hi3D)`.slice(0, 60);
    await renameAsset(asset.id, name);
    setPending(item.id, null);
    onModelRef.current(modelRefOf(asset));
    if (!live()) return;
    setView({ s: "done", name });
  };

  useEffect(() => {
    const g = ++gen.current;
    const p = pendingFor(item.id);
    if (p) follow(p.taskId, p.credits).catch(problem);
    else
      hi3d
        .status()
        .then((st) => gen.current === g && setView(st.connected ? { s: "idle" } : { s: "unavailable", message: "Connect Hi3D on the Assets page first.", toAssets: true }))
        .catch(problem);
    return () => {
      gen.current++;
    };
  }, [item.id]);

  const photo = sharper ?? item.photo;

  const getQuote = async () => {
    if (!photo) return;
    setView({ s: "quoting" });
    try {
      const { image, mime } = await photoForHi3d(photo);
      setView({ s: "quoted", q: await hi3d.quote(image, mime) });
    } catch (e) {
      problem(e);
    }
  };

  const confirm = async (q: Hi3dQuote) => {
    setView({ s: "starting", q });
    try {
      const { taskId, credits } = await hi3d.generate(q.quoteId);
      setPending(item.id, { taskId, credits, startedAt: Date.now() });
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
      <p className="mt-0.5 text-xs text-muted">From the item photo. You see the price in credits before anything is spent.</p>

      {view.s === "checking" && <p className="mt-3 text-sm text-muted">Checking Hi3D…</p>}

      {view.s === "unavailable" && (
        <p className="mt-3 text-sm text-muted">
          {view.message}{" "}
          {view.toAssets && (
            <Link href="/assets" className="font-semibold text-forest hover:underline">
              Open Assets
            </Link>
          )}
        </p>
      )}

      {(view.s === "idle" || view.s === "failed") && (
        <div className="mt-3 space-y-2">
          {view.s === "failed" && <p className="text-sm text-red-400">{view.message}</p>}
          {pendingFor(item.id) ? (
            <button
              type="button"
              className="btn-primary w-full justify-center"
              onClick={() => {
                const p = pendingFor(item.id);
                if (p) follow(p.taskId, p.credits).catch(problem);
              }}
            >
              Check on the model again
            </button>
          ) : photo ? (
            <button type="button" className="btn-primary w-full justify-center" onClick={() => void getQuote()}>
              Get the price (free)
            </button>
          ) : (
            <p className="text-sm text-muted">Add a photo of the item first.</p>
          )}
          <button type="button" className="flex items-center gap-1.5 text-xs text-muted hover:text-forest" onClick={() => fileRef.current?.click()}>
            <ImagePlus className="h-3.5 w-3.5" /> {sharper ? `Using ${sharper.name}` : "Use a sharper photo for this"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              if (!PHOTO_TYPES.test(f.type) || f.size > PHOTO_MAX_BYTES) return setView({ s: "failed", message: "Pick a PNG, JPG or WebP under 8 MB." });
              setSharper(f);
              setView({ s: "idle" });
            }}
          />
        </div>
      )}

      {view.s === "quoting" && (
        <p className="mt-3 flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Sending the photo and asking Hi3D for a price…
        </p>
      )}

      {(view.s === "quoted" || view.s === "starting") && <Quote q={view.q} busy={view.s === "starting"} onConfirm={() => void confirm(view.q)} onCancel={() => setView({ s: "idle" })} />}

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
          <Box className="mt-0.5 h-4 w-4 shrink-0" /> Added “{view.name}” to Assets and set it as this item’s model. It is back in review for the vendor to check.
        </p>
      )}
    </section>
  );
}

function Quote({ q, busy, onConfirm, onCancel }: { q: Hi3dQuote; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const overCap = q.credits > q.maxCredits;
  const short = q.balance !== null && q.balance < q.credits;
  return (
    <div className="mt-3 rounded-xl border border-line p-3">
      <p className="text-sm">
        This model costs <strong>{q.credits} credits</strong>
        {q.balance !== null && <span className="text-muted"> · you have {q.balance}</span>}.
      </p>
      <p className="mt-1 text-xs text-muted">Hi3D v3.0, textured, private. Credits are not returned if you do not like the result.</p>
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
