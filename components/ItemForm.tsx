"use client";

import { useRef, useState } from "react";
import { ImagePlus, Plus, X } from "lucide-react";
import { Segmented } from "@/components/Segmented";
import { CATEGORIES, MAX_COLOURS, validateItem, type ItemErrors, type ItemFields } from "@/lib/items";
import { PHOTO_MAX_BYTES, PHOTO_TYPES, shrinkImage } from "@/lib/image";
import { toSen } from "@/lib/quote";
import type { PriceUnit } from "@/lib/types";

/**
 * Vendor item form. Sizes and price are typed by the vendor: the 3D model only shows the shape,
 * code uses these numbers for fit and money.
 */
export function ItemForm({ initial, submitLabel, onSubmit, onCancel, note }: { initial: ItemFields; submitLabel: string; onSubmit: (f: ItemFields) => void; onCancel?: () => void; note?: string }) {
  const [f, setF] = useState<ItemFields>(initial);
  const [rmText, setRmText] = useState(initial.priceSen ? String(initial.priceSen / 100) : "");
  const [errors, setErrors] = useState<ItemErrors>({});
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (p: Partial<ItemFields>) => setF((x) => ({ ...x, ...p }));

  const onFile = async (file?: File) => {
    setPhotoErr(null);
    if (!file) return;
    if (!PHOTO_TYPES.test(file.type)) return setPhotoErr("Use a PNG, JPG or WebP photo.");
    if (file.size > PHOTO_MAX_BYTES) return setPhotoErr("Photo must be 8 MB or smaller.");
    try {
      set({ photo: await shrinkImage(file) });
    } catch {
      setPhotoErr("Could not read that photo.");
    }
  };

  const cm = (v: string) => {
    const n = Math.round(Number(v));
    return v.trim() === "" || !Number.isFinite(n) ? 0 : n;
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(rmText.replace(/,/g, ""));
    const next = { ...f, name: f.name.trim(), vendor: f.vendor.trim(), priceSen: rmText.trim() === "" ? 0 : Number.isFinite(n) ? toSen(n) : -1 };
    const errs = validateItem(next);
    setErrors(errs);
    if (Object.keys(errs).length === 0) onSubmit(next);
  };

  const Err = ({ k }: { k: keyof ItemFields }) => (errors[k] ? <p className="mt-1 text-xs text-red-400">{errors[k]}</p> : null);

  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[260px_1fr]" noValidate>
      <div>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
        {f.photo ? (
          <div className="relative aspect-square overflow-hidden rounded-2xl border border-line">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={f.photo} alt="Item photo" className="h-full w-full object-cover" />
            <button type="button" onClick={() => set({ photo: null })} className="absolute right-2 top-2 rounded-lg bg-canvas/90 p-1.5" aria-label="Remove photo">
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              onFile(e.dataTransfer.files?.[0]);
            }}
            className="flex aspect-square w-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-line bg-sage-tint/50 px-4 text-center text-sm transition hover:border-sage/50"
          >
            <ImagePlus className="h-6 w-6 text-forest" />
            <span className="font-semibold text-forest">Add the item’s photo</span>
            <span className="text-xs text-muted">One clear photo on a plain background. PNG, JPG or WebP.</span>
          </button>
        )}
        {photoErr && <p className="mt-2 text-xs text-red-400">{photoErr}</p>}
        <p className="mt-3 text-xs leading-relaxed text-muted">The same photo goes to Hi3D to make the 3D model. The photo is resized here so it fits in browser storage.</p>
      </div>

      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="it-name">
              Item name
            </label>
            <input id="it-name" className="field" maxLength={60} placeholder="e.g. Floral arch" value={f.name} onChange={(e) => set({ name: e.target.value })} />
            <Err k="name" />
          </div>
          <div>
            <label className="label" htmlFor="it-vendor">
              Vendor
            </label>
            <input id="it-vendor" className="field" maxLength={60} placeholder="e.g. Melati Florist" value={f.vendor} onChange={(e) => set({ vendor: e.target.value })} />
            <Err k="vendor" />
          </div>
          <div>
            <label className="label" htmlFor="it-cat">
              Category
            </label>
            <select id="it-cat" className="field" value={f.category} onChange={(e) => set({ category: e.target.value })}>
              {CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <span className="label">Price</span>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex flex-1 items-center rounded-xl border border-line bg-canvas pl-3.5 text-sm focus-within:border-sage">
                <span className="text-muted">RM</span>
                <input aria-label="Price in RM" inputMode="decimal" className="w-full bg-transparent px-2 py-2.5 outline-none" placeholder="350" value={rmText} onChange={(e) => setRmText(e.target.value)} />
              </span>
              <Segmented<PriceUnit>
                value={f.priceUnit}
                onChange={(v) => set({ priceUnit: v })}
                options={[
                  { v: "rent", label: "Rent" },
                  { v: "sale", label: "Sale" },
                ]}
              />
            </div>
            <Err k="priceSen" />
          </div>
        </div>

        <div>
          <span className="label">Real size, measured (cm)</span>
          <div className="grid grid-cols-3 gap-3">
            {(
              [
                ["widthCm", "Width"],
                ["depthCm", "Depth"],
                ["heightCm", "Height"],
              ] as const
            ).map(([k, label]) => (
              <div key={k}>
                <input aria-label={`${label} in cm`} inputMode="numeric" className="field" placeholder={label} value={f[k] || ""} onChange={(e) => set({ [k]: cm(e.target.value) })} />
                <div className="mt-1 text-xs text-muted">{label}</div>
                <Err k={k} />
              </div>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted">The fit check uses these numbers, not the 3D model.</p>
        </div>

        <div>
          <span className="label">Colours it comes in</span>
          <div className="flex flex-wrap items-center gap-2">
            {f.colours.map((c, i) => (
              <span key={i} className="flex items-center gap-1 rounded-lg border border-line bg-canvas p-1">
                <input
                  type="color"
                  aria-label={`Colour ${i + 1}`}
                  value={c}
                  onChange={(e) => set({ colours: f.colours.map((x, j) => (j === i ? e.target.value : x)) })}
                  className="h-7 w-8 cursor-pointer rounded border-0 bg-transparent"
                />
                <button type="button" aria-label={`Remove colour ${i + 1}`} className="text-muted hover:text-red-400" onClick={() => set({ colours: f.colours.filter((_, j) => j !== i) })}>
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
            {f.colours.length < MAX_COLOURS && (
              <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => set({ colours: [...f.colours, "#d9b26a"] })}>
                <Plus className="h-3.5 w-3.5" /> Colour
              </button>
            )}
          </div>
          <Err k="colours" />
        </div>

        <div>
          <label className="label" htmlFor="it-model">
            3D model file <span className="font-normal text-muted">(optional)</span>
          </label>
          <input
            id="it-model"
            className="field font-mono text-sm"
            placeholder="/models/floral-arch.glb"
            value={f.modelUrl ?? ""}
            onChange={(e) => set({ modelUrl: e.target.value.trim() || null })}
          />
          <p className="mt-1 text-xs text-muted">The GLB from Hi3D, saved in the app’s public/models folder.</p>
          <Err k="modelUrl" />
        </div>

        {note && <p className="rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-muted">{note}</p>}

        <div className="flex flex-wrap justify-end gap-2 pt-2">
          {onCancel && (
            <button type="button" className="btn-ghost" onClick={onCancel}>
              Cancel
            </button>
          )}
          <button type="submit" className="btn-primary">
            {submitLabel}
          </button>
        </div>
      </div>
    </form>
  );
}
