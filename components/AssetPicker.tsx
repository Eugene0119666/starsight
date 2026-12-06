"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Loader2, Upload, X } from "lucide-react";
import { AssetThumb } from "@/components/AssetThumb";
import { AssetError, addFile, photoDataUrl, useAssets } from "@/lib/asset-store";
import { fmtBytes, uploadKind, type Asset, type AssetKind } from "@/lib/assets";

const ACCEPT: Record<AssetKind, string> = { photo: "image/png,image/jpeg,image/webp", model: ".glb,model/gltf-binary" };

/** Upload a file into the asset library. Shared by the picker and the Assets page. */
export function useUpload(onAdded?: (r: Awaited<ReturnType<typeof addFile>>) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upload = async (files: FileList | File[] | null | undefined, only?: AssetKind) => {
    setError(null);
    const list = Array.from(files ?? []);
    if (!list.length) return;
    setBusy(true);
    try {
      for (const f of list) {
        const k = uploadKind(f);
        if ("error" in k) throw new AssetError(k.error);
        if (only && k.kind !== only) throw new AssetError(only === "photo" ? "Pick a PNG, JPG or WebP photo here." : "Pick a GLB 3D model here.");
        onAdded?.(await addFile(f));
      }
    } catch (e) {
      setError(e instanceof AssetError ? e.message : "Could not add that file.");
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, upload };
}

/**
 * Choose a photo or 3D model from the asset library, or add a new one (it is kept for next time).
 * A photo comes with its data URL, ready to copy onto an item or event. Closes with Escape or the close button.
 */
export function AssetPicker({ kind, onPick, onClose }: { kind: AssetKind; onPick: (a: Asset, dataUrl: string | null) => void; onClose: () => void }) {
  const lib = useAssets();
  const fileRef = useRef<HTMLInputElement>(null);
  const { busy, error, upload } = useUpload((r) => onPick(r.asset, r.dataUrl));
  const list = [...lib.uploads, ...lib.builtIn].filter((a) => a.kind === kind);
  const title = kind === "photo" ? "Choose a photo" : "Choose a 3D model";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="card flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div>
            <h2 className="font-semibold">{title}</h2>
            <p className="text-xs text-muted">From your assets. A new file is kept there for next time.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-sage-soft hover:text-ink" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-5">
          <input ref={fileRef} type="file" accept={ACCEPT[kind]} className="hidden" onChange={(e) => upload(e.target.files, kind)} />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void upload(e.dataTransfer.files, kind);
              }}
              className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-line bg-sage-tint/50 px-3 text-center text-sm transition hover:border-sage/50"
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin text-forest" /> : <Upload className="h-5 w-5 text-forest" />}
              <span className="font-semibold text-forest">{busy ? "Adding…" : kind === "photo" ? "Add a photo" : "Add a GLB"}</span>
              <span className="text-xs text-muted">{kind === "photo" ? "PNG, JPG or WebP" : "A GLB file, as small as you can"}</span>
            </button>
            {list.map((a) => (
              <button key={a.id} type="button" onClick={async () => onPick(a, a.kind === "photo" ? await photoDataUrl(a.id) : null)} className="group flex flex-col gap-1.5 rounded-xl border border-line bg-canvas p-2 text-left transition hover:border-sage/60">
                <AssetThumb asset={a} className="aspect-square h-auto w-full" />
                <span className="truncate text-sm font-semibold">{a.name}</span>
                <span className="text-xs text-muted">
                  {a.builtIn ? "Built in" : "Uploaded"} · {fmtBytes(a.bytes)}
                </span>
              </button>
            ))}
          </div>
          {!lib.ready && <p className="mt-3 text-sm text-muted">Loading your assets…</p>}
          {lib.ready && list.length === 0 && <p className="mt-3 text-sm text-muted">No {kind === "photo" ? "photos" : "3D models"} yet. Add one above.</p>}
          {(error || lib.error) && <p className="mt-3 text-sm text-red-400">{error ?? lib.error}</p>}
        </div>

        <div className="border-t border-line px-5 py-3 text-xs text-muted">
          Manage everything on the{" "}
          <Link href="/assets" className="font-semibold text-forest hover:underline">
            Assets
          </Link>{" "}
          page.
        </div>
      </div>
    </div>
  );
}
