"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Camera, Check, ChevronDown } from "lucide-react";
import { Hi3dMakeModel } from "@/components/Hi3dMakeModel";
import { MAX_PROMPT } from "@/lib/hi3d/core";
import { addFile } from "@/lib/asset-store";
import { modelRefOf, uploadKind } from "@/lib/assets";
import { DEFAULT_QUAD, type Wall } from "@/lib/room-from-photos";
import type { Space } from "@/lib/types";
import { venueModelOf } from "@/lib/venue-model";

const Preview = dynamic(() => import("@/components/ItemScene"), { ssr: false });

const directions: { key: Wall; label: string }[] = [
  { key: "front", label: "Front photo" },
  { key: "rear", label: "Back photo" },
  { key: "left", label: "Left photo" },
  { key: "right", label: "Right photo" },
];
const dimensions = [
  { key: "depthCm", label: "Length (m)", min: 2 },
  { key: "widthCm", label: "Width (m)", min: 2 },
  { key: "heightCm", label: "Height (m)", min: 1.5 },
] as const;

export function PhotoVenueStep({ eventId, space, venueName, canContinue, onBuilt, onContinue }: {
  eventId: string;
  space: Space;
  venueName: string;
  canContinue: boolean;
  onBuilt: (space: Space) => void;
  onContinue: () => void;
}) {
  const model = venueModelOf(space);
  const [files, setFiles] = useState<Partial<Record<Wall, File>>>({});
  const [sizes, setSizes] = useState(() => ({
    depthCm: model || canContinue ? String(space.depthCm / 100) : "",
    widthCm: model || canContinue ? String(space.widthCm / 100) : "",
    heightCm: model || canContinue ? String(space.heightCm / 100) : "",
  }));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [remark, setRemark] = useState("");
  const [error, setError] = useState("");
  const pending = useRef(false);
  const complete = Boolean(files.front)
    && dimensions.every(({ key, min }) => Number(sizes[key]) >= min && Number(sizes[key]) <= 100);

  const dimensionsCm = {
    widthCm: Math.round(Number(sizes.widthCm) * 100),
    depthCm: Math.round(Number(sizes.depthCm) * 100),
    heightCm: Math.round(Number(sizes.heightCm) * 100),
  };
  const hi3dFiles = complete ? directions.flatMap(({ key }) => files[key] ? [files[key]] : []) : [];
  const dimensionsKey = `protodrop:hi3d-venue-dimensions:${eventId}`;
  function attachVenue(modelRef: string) {
    const saved = JSON.parse(sessionStorage.getItem(dimensionsKey) ?? "null") as typeof dimensionsCm | null;
    onBuilt({
      kind: "room", widthCm: space.widthCm, depthCm: space.depthCm, heightCm: space.heightCm,
      ...saved, kit: null, venueModel: modelRef,
    });
    sessionStorage.removeItem(dimensionsKey);
    setDirty(false);
  }

  async function build(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!complete || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    const urls: string[] = [];
    try {
      const photos: Partial<Record<Wall, { src: string; quad: typeof DEFAULT_QUAD }>> = {};
      for (const { key } of directions) {
        const file = files[key];
        if (!file) continue;
        const src = URL.createObjectURL(file);
        urls.push(src);
        photos[key] = { src, quad: DEFAULT_QUAD };
      }
      const { widthCm, depthCm, heightCm } = dimensionsCm;
      const { buildRoomGlb } = await import("@/lib/room-build");
      const glb = await buildRoomGlb({ widthCm, lengthCm: depthCm, heightCm, stage: null }, photos);
      const file = new File([glb], `${(venueName.trim() || "Venue from photos").slice(0, 58)}.glb`, { type: "model/gltf-binary" });
      const { asset } = await addFile(file);
      onBuilt({ kind: "room", widthCm, depthCm, heightCm, kit: null, venueModel: modelRefOf(asset) });
      setDirty(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not build the venue.");
    } finally {
      for (const url of urls) URL.revokeObjectURL(url);
      pending.current = false;
      setBusy(false);
    }
  }

  function pick(key: Wall, input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    const result = uploadKind(file);
    if ("error" in result || result.kind !== "photo") {
      input.value = "";
      setError("error" in result ? result.error : "Choose a JPG, PNG or WebP photo.");
      return;
    }
    setFiles((previous) => ({ ...previous, [key]: file }));
    setDirty(true);
    setError("");
  }

  const ready = Boolean(model && !dirty);
  const optionalCount = directions.slice(1).filter(({ key }) => files[key]).length;
  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-5 sm:px-6">
        <div>
          <h2 className="text-xl font-bold">Build your 3D venue</h2>
          <p className="mt-1 text-sm text-muted">Use a front photo and the room dimensions. Extra angles are optional.</p>
        </div>
        {ready && <span className="inline-flex items-center gap-1.5 rounded-lg bg-sage-tint px-2.5 py-1.5 text-xs font-semibold text-forest"><Check className="h-3.5 w-3.5" /> Venue ready</span>}
      </div>
      <div className={model ? "grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]" : ""}>
        <div className="min-w-0 p-5 sm:p-6">
          <form className="space-y-4" onSubmit={build}>
            <fieldset disabled={busy} className="space-y-4">
              <PhotoInput label="Front photo" file={files.front} primary onChange={(input) => pick("front", input)} />
              <details className="group rounded-xl border border-line px-3 py-2.5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-ink">
                  <span>Other angles <span className="font-normal text-muted">· {optionalCount ? `${optionalCount} added` : "optional"}</span></span>
                  <ChevronDown className="h-4 w-4 text-muted transition group-open:rotate-180" />
                </summary>
                <div className="mt-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
                  {directions.slice(1).map(({ key, label }) => (
                    <PhotoInput key={key} label={label} file={files[key]} onChange={(input) => pick(key, input)} />
                  ))}
                </div>
              </details>
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                {dimensions.map(({ key, label, min }) => (
                  <label className="block min-w-0" key={key}>
                    <span className="label">{label}</span>
                    <input className="field" type="number" min={min} max={100} step="0.01" value={sizes[key]} onChange={(event) => {
                      setSizes((previous) => ({ ...previous, [key]: event.target.value }));
                      setDirty(true);
                    }} required />
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="flex flex-wrap gap-2">
              {!ready && <button type="submit" className="btn-primary" disabled={!complete || busy}>{busy ? "Building 3D…" : "Build 3D venue"}</button>}
              {(model || canContinue) && !dirty && !busy && (
                <button type="button" className="btn-primary" onClick={onContinue}>Continue to layout <ArrowRight className="h-4 w-4" /></button>
              )}
            </div>
            {!ready && !busy && !complete && <p className="text-xs text-muted">{files.front ? "Enter the width, length and height to build the venue." : "Add a front photo to get started."}</p>}
            {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
          </form>
          <details className="group mt-5 border-t border-line pt-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-ink">
              Generate with Hi3D <ChevronDown className="h-4 w-4 text-muted transition group-open:rotate-180" />
            </summary>
            <label className="mt-4 block">
              <span className="label">Remark <span className="font-normal text-muted">(optional)</span></span>
              <textarea className="field" rows={3} maxLength={MAX_PROMPT} value={remark} onChange={(event) => setRemark(event.target.value)}
                placeholder="Describe the venue details you want Hi3D to preserve or add." />
            </label>
            <div className="mt-3">
              <Hi3dMakeModel
                item={{ id: `venue-${eventId}`, name: venueName.trim() || "Venue", photo: null, category: "Venue", colours: [], ...dimensionsCm }}
                venueInput={{ files: hi3dFiles, remark, onQuote: () => sessionStorage.setItem(dimensionsKey, JSON.stringify(dimensionsCm)) }}
                onModel={attachVenue}
              />
            </div>
          </details>
        </div>
        {model && (
          <div className="relative min-h-[330px] overflow-hidden border-t border-line bg-[#1e1d1a] lg:border-l lg:border-t-0" aria-label="3D venue preview" role="region">
            <div className="absolute inset-0"><Preview space={space} placements={[]} items={[]} /></div>
            <span className="pointer-events-none absolute right-3 top-3 rounded-lg bg-canvas/85 px-2.5 py-1.5 text-xs text-ink">Drag to rotate</span>
          </div>
        )}
      </div>
    </section>
  );
}

function PhotoInput({ label, file, primary = false, onChange }: {
  label: string;
  file?: File;
  primary?: boolean;
  onChange: (input: HTMLInputElement) => void;
}) {
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setThumbnail(null); return; }
    const src = URL.createObjectURL(file);
    setThumbnail(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);

  return (
    <label className={`flex cursor-pointer items-center gap-3 overflow-hidden rounded-xl border border-dashed border-line bg-canvas px-3 py-3 transition hover:border-sage/70 focus-within:ring-2 focus-within:ring-sage ${primary ? "min-h-20" : "min-h-14"}`}>
      {thumbnail ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={thumbnail} alt="" className="h-12 w-16 shrink-0 rounded-lg object-cover" />
      ) : <Camera className="h-5 w-5 shrink-0 text-forest" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{label}</span>
        <span className="block truncate text-xs text-muted">{file?.name ?? (primary ? "Choose a photo facing the far wall" : "Choose a photo")}</span>
      </span>
      <input className="sr-only" aria-label={label} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => onChange(event.currentTarget)} />
    </label>
  );
}
