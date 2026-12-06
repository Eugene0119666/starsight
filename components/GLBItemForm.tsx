"use client";

import { useState, type FormEvent } from "react";
import { AssetPicker, useUpload } from "@/components/AssetPicker";
import { Hi3dMakeModel, type Hi3dSubject } from "@/components/Hi3dMakeModel";
import { decorPrompt } from "@/lib/hi3d/core";
import { itemFacts } from "@/lib/hi3d/prompt";
import { findModel, useAssets } from "@/lib/asset-store";
import { modelRefOf } from "@/lib/assets";
import { emptyItem, PRICE_MAX_SEN, SIZE_MAX_CM, type ItemFields } from "@/lib/items";
import { toSen } from "@/lib/quote";

/**
 * An item is a GLB with a name and a price; its size is read from the GLB. The GLB is uploaded, picked from Assets,
 * or made here from photos with Hi3D under "References · Hi3D" (Claude writes the description Hi3D gets,
 * components/Hi3dMakeModel). ?references on the item page opens that section.
 */
export function GLBItemForm({ initial = emptyItem(), hi3dKey = "new-item", showReferences = false, allowAssetPicker = true, onSave }: { initial?: ItemFields; hi3dKey?: string; showReferences?: boolean; allowAssetPicker?: boolean; onSave: (fields: ItemFields) => void }) {
  const assets = useAssets();
  const [name, setName] = useState(initial.name);
  const [price, setPrice] = useState(String(initial.priceSen / 100));
  const [model, setModel] = useState(initial.modelUrl);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const pick = (asset: NonNullable<ReturnType<typeof findModel>>) => {
    setModel(modelRefOf(asset));
    setName((value) => value || asset.name.slice(0, 60));
    setError("");
  };
  const upload = useUpload(({ asset }) => pick(asset));
  const selected = findModel(assets, model);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || upload.busy || !model || !name.trim()) return;
    const priceSen = toSen(Number(price));
    if (!price.trim() || !Number.isInteger(priceSen) || priceSen < 0 || priceSen > PRICE_MAX_SEN) return;
    setError("");
    setSaving(true);
    try {
      let { widthCm, depthCm, heightCm } = initial;
      if (model !== initial.modelUrl || !heightCm) {
        const { loadModel } = await import("@/lib/glb");
        const { box } = await loadModel(model);
        const size = [box.max.x - box.min.x, box.max.z - box.min.z, box.max.y - box.min.y];
        if (size.some((n) => !Number.isFinite(n) || n < 0) || !size.some((n) => n > 0)) throw new Error("The GLB has no usable geometry.");
        const cm = size.map((n) => Math.max(1, Math.round(n * 100)));
        if (cm.some((n) => n > SIZE_MAX_CM)) throw new Error("Export the GLB at its real size in metres (up to 20 m per side).");
        [widthCm, depthCm, heightCm] = cm;
      }
      onSave({ ...initial, name: name.trim(), priceSen, widthCm, depthCm, heightCm, modelUrl: model });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this item.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    <form className="space-y-4" onSubmit={submit}>
      <label className="block"><span className="label">Item name</span><input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required /></label>
      <label className="block"><span className="label">Price (MYR)</span><input className="field" type="number" min="0" max={PRICE_MAX_SEN / 100} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} required /></label>
      <div>
        <label className="block"><span className="label">GLB model</span><input className="field" type="file" accept=".glb,model/gltf-binary" disabled={saving || upload.busy} onChange={(e) => { void upload.upload(e.target.files, "model"); e.target.value = ""; }} /></label>
        {allowAssetPicker && <button type="button" className="btn-ghost mt-2" disabled={saving || upload.busy} onClick={() => setPicking(true)}>Choose from Assets</button>}
        {model && <p className="mt-2 text-sm text-muted">{selected?.name ?? model.split("/").at(-1)}</p>}
      </div>
      {picking && <AssetPicker kind="model" onClose={() => setPicking(false)} onPick={(asset) => { pick(asset); setPicking(false); }} />}
      {(error || upload.error) && <p role="alert" className="text-sm text-red-400">{error || upload.error}</p>}
      <button className="btn-primary" disabled={saving || upload.busy || !model}>{saving || upload.busy ? "Saving…" : "Save item"}</button>
    </form>
    <details className="mt-4" open={showReferences || undefined}>
      <summary className="cursor-pointer text-sm font-semibold">Make it from photos or video</summary>
      <div className="mt-2">
        <Hi3dMakeModel subject={hi3dSubject(hi3dKey, { ...initial, name })} onModel={(_, asset) => pick(asset)} />
      </div>
    </details>
    </>
  );
}

/** What Hi3D makes for this item: its photo if it has one, and its name, kind, size and colours for Claude's description. */
function hi3dSubject(key: string, item: ItemFields): Hi3dSubject {
  const name = item.name.trim() || "Décor item";
  return { key, kind: "item", name, photo: item.photo ?? null, facts: itemFacts(item), template: decorPrompt({ ...item, name }) };
}
