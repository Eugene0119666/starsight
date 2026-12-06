"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { TopBar } from "@/components/TopBar";
import { Hi3dMakeModel } from "@/components/Hi3dMakeModel";
import { GLBItemForm, MODEL_SOURCES, type ModelSource } from "@/components/GLBItemForm";
import { Segmented } from "@/components/Segmented";
import { useUpload } from "@/components/AssetPicker";
import { setVenuePrice } from "@/lib/asset-store";
import { createItem } from "@/lib/store";
import { emptyItem, PRICE_MAX_SEN, type ItemFields } from "@/lib/items";
import { isModelRef, type Asset } from "@/lib/assets";
import { toSen } from "@/lib/quote";

export default function NewAssetPage() {
  const router = useRouter();
  const [initial, setInitial] = useState<ItemFields | null>(null);
  const [category, setCategory] = useState<"item" | "venue">("item");
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const model = query.get("model");
    setCategory(query.get("category") === "venue" ? "venue" : "item");
    setInitial({ ...emptyItem(), modelUrl: model && isModelRef(model) ? model : null });
  }, []);

  return (
    <>
      <TopBar crumbs={[{ label: "Assets", href: "/assets" }, { label: "Add asset" }]} />
      <main className="mx-auto max-w-lg px-6 py-8">
        <h1 className="text-3xl font-bold tracking-tight">Add asset</h1>
        {initial && (
          <section className="card mt-5 space-y-4 p-5">
            <div><label htmlFor="asset-category" className="label">Category</label>
              <select id="asset-category" className="field" value={category} onChange={(e) => setCategory(e.target.value === "venue" ? "venue" : "item")}>
                <option value="item">Item</option>
                <option value="venue">Venue</option>
              </select>
            </div>
            {category === "venue" ? (
              <VenueForm onSave={() => router.push("/assets?category=venue")} />
            ) : (
              <GLBItemForm allowAssetPicker={false} initial={initial} onSave={(fields) => {
                createItem({ ...fields, note: "" });
                router.push("/assets");
              }} />
            )}
          </section>
        )}
      </main>
    </>
  );
}

function VenueForm({ onSave }: { onSave: () => void }) {
  const [model, setModel] = useState<Asset | null>(null);
  const [source, setSource] = useState<ModelSource>("photos");
  const [price, setPrice] = useState("0");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const upload = useUpload(({ asset }) => setModel(asset));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!model || upload.busy || saving) return;
    const priceSen = toSen(Number(price));
    if (!price.trim() || !Number.isInteger(priceSen) || priceSen < 0 || priceSen > PRICE_MAX_SEN) return;
    setSaving(true);
    setError("");
    try {
      await setVenuePrice(model.id, priceSen);
      onSave();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the venue.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    <form id="venue-form" className="space-y-4" onSubmit={save}>
      <label className="block"><span className="label">Price (MYR)</span><input className="field" type="number" min="0" max={PRICE_MAX_SEN / 100} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} required /></label>
      <div>
        <p className="label">Make the 3D model from</p>
        <Segmented<ModelSource> value={source} options={MODEL_SOURCES} onChange={setSource} />
      </div>
      {source === "glb" && <label className="block"><span className="label">GLB model</span><input className="field" type="file" accept=".glb,model/gltf-binary" disabled={upload.busy || saving} onChange={(e) => { void upload.upload(e.target.files, "model"); e.target.value = ""; }} /></label>}
    </form>
    {source === "photos" && (
      <div className="mt-4">
        <Hi3dMakeModel
          subject={{
            key: "new-venue",
            kind: "venue",
            name: model?.name ?? "New venue",
            photo: null,
            facts: "event venue; its size is not measured yet",
            template: "Reconstruct the visible venue as a single open-backed cutaway: its floor and markings, walls, openings, roof or ceiling and fixed features such as a stage, as the pictures show them. Keep the camera-facing side open for an interior view. Preserve relative placement and empty floor; add nothing that is not visible.",
          }}
          onModel={(_, asset) => setModel(asset)}
        />
      </div>
    )}
    <div className="mt-4 space-y-2">
      {model && <p className="text-sm text-muted">Model: {model.name}</p>}
      {(error || upload.error) && <p role="alert" className="text-sm text-red-400">{error || upload.error}</p>}
      <button type="submit" form="venue-form" className="btn-primary" disabled={!model || upload.busy || saving}>Save venue</button>
    </div>
    </>
  );
}
