"use client";

import dynamic from "next/dynamic";
import { useRef, useState, type FormEvent } from "react";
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

  return (
    <section className="card p-5 sm:p-6">
      <h2 className="text-lg font-bold">Upload images to 3D</h2>
      <p className="mt-1 text-sm text-muted">Front photo and dimensions are required.</p>
      <form className="mt-4 space-y-4" onSubmit={build}>
        <fieldset disabled={busy} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {directions.map(({ key, label }) => (
              <label className="block" key={key}>
                <span className="label">{label} {key === "front" ? null : <span className="font-normal text-muted">(optional)</span>}</span>
                <input aria-label={label} className="field" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
                  const file = event.target.files?.[0];
                  const result = file && uploadKind(file);
                  if (result && ("error" in result || result.kind !== "photo")) {
                    event.target.value = "";
                    setFiles((previous) => ({ ...previous, [key]: undefined }));
                    setDirty(true);
                    setError("error" in result ? result.error : "Choose a JPG, PNG or WebP photo.");
                    return;
                  }
                  setFiles((previous) => ({ ...previous, [key]: file }));
                  setDirty(true);
                  setError("");
                }} />
              </label>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-3">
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
          <label className="block">
            <span className="label">Remark <span className="font-normal text-muted">(optional)</span></span>
            <textarea className="field" rows={3} maxLength={MAX_PROMPT} value={remark} onChange={(event) => setRemark(event.target.value)}
              placeholder="Describe the venue details you want Hi3D to preserve or add." />
          </label>
        </fieldset>
        <button type="submit" className="btn-primary" disabled={!complete || busy}>{busy ? "Building 3D…" : "Build 3D venue"}</button>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </form>
      <div className="mt-4">
        <Hi3dMakeModel
          item={{ id: `venue-${eventId}`, name: venueName.trim() || "Venue", photo: null, category: "Venue", colours: [], ...dimensionsCm }}
          venueInput={{ files: hi3dFiles, remark, onQuote: () => sessionStorage.setItem(dimensionsKey, JSON.stringify(dimensionsCm)) }}
          onModel={attachVenue}
        />
      </div>
      {model && (
        <div className="relative mt-5 h-[420px] overflow-hidden rounded-2xl border border-line" aria-label="3D venue preview" role="region">
          <Preview space={space} placements={[]} items={[]} />
        </div>
      )}
      {(model || canContinue) && !dirty && !busy && <button type="button" className="btn-primary mt-4" onClick={onContinue}>Continue to layout</button>}
    </section>
  );
}
