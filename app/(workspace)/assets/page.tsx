"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Cloud, Loader2, Pencil, Plus, Trash2, TriangleAlert, Upload } from "lucide-react";
import { TopBar } from "@/components/TopBar";
import { Segmented } from "@/components/Segmented";
import { AssetThumb } from "@/components/AssetThumb";
import { useUpload } from "@/components/AssetPicker";
import { Hi3dConnect } from "@/components/Hi3dConnect";
import { LibraryStatus } from "@/components/LibraryStatus";
import { deleteAsset, renameAsset, useAssets } from "@/lib/asset-store";
import { MODEL_WARN_BYTES, NAME_MAX, fmtBytes, itemsUsingModel, modelRefOf, type Asset, type AssetKind } from "@/lib/assets";
import { useDB } from "@/lib/store";

type Filter = "all" | AssetKind;

/**
 * The asset library: photos and 3D models added once and picked again for any item or event. Files are kept in this
 * browser and, with the studio key, in the studio library on the app server; built-in models come from public/models.
 */
export default function AssetsPage() {
  const lib = useAssets();
  const db = useDB();
  const [filter, setFilter] = useState<Filter>("all");
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const { busy, error, upload } = useUpload((r) => setNote(r.existed ? `“${r.asset.name}” is already in your assets.` : `Added “${r.asset.name}”.`));
  const all = [...lib.uploads, ...lib.builtIn];
  const shown = all.filter((a) => filter === "all" || a.kind === filter);
  const count = (f: Filter) => all.filter((a) => f === "all" || a.kind === f).length;

  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Assets" }]} />
      <main className="mx-auto max-w-6xl px-6 py-8 lg:px-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Assets</h1>
            <p className="mt-1 max-w-2xl text-muted">Photos and 3D models you have added. Add a file once, then pick it for any item or event without uploading it again.</p>
          </div>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} {busy ? "Adding…" : "Add photos or models"}
          </button>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,.glb,model/gltf-binary"
            className="hidden"
            onChange={(e) => {
              setNote(null);
              void upload(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        <Hi3dConnect />
        <LibraryStatus />

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            setNote(null);
            void upload(e.dataTransfer.files);
          }}
          className="mt-5 rounded-2xl border border-dashed border-line bg-sage-tint/40 px-4 py-3 text-center text-sm text-muted"
        >
          Drop photos (PNG, JPG, WebP) or GLB models here. The same file added twice is kept once.
        </div>
        {(error || lib.error) && <p className="mt-3 text-sm text-red-400">{error ?? lib.error}</p>}
        {note && !error && <p className="mt-3 text-sm text-emerald-300">{note}</p>}

        <div className="mt-6">
          <Segmented<Filter>
            value={filter}
            onChange={setFilter}
            options={[
              { v: "all", label: `All (${count("all")})` },
              { v: "photo", label: `Photos (${count("photo")})` },
              { v: "model", label: `3D models (${count("model")})` },
            ]}
          />
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((a) => (
            <AssetCard key={a.id} asset={a} usedBy={a.kind === "model" ? itemsUsingModel(a, db.items).map((i) => i.name) : []} />
          ))}
        </div>
        {lib.ready && shown.length === 0 && <p className="mt-2 text-sm text-muted">Nothing here yet.</p>}
        {!lib.ready && <p className="mt-2 text-sm text-muted">Loading your assets…</p>}

        <p className="mt-8 max-w-3xl text-xs leading-relaxed text-muted">
          Uploaded files are kept in this browser, and in the studio library when it is on: another laptop with the studio key lists them at once and downloads each file the first time it is used.
          When you publish a client link, the 3D models it uses are copied with it so the client’s phone can show them. Photos are copied into each item or event that uses them, so deleting a photo
          here changes nothing else.
        </p>
      </main>
    </>
  );
}

function AssetCard({ asset: a, usedBy }: { asset: Asset; usedBy: string[] }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(a.name);
  const [confirm, setConfirm] = useState(false);
  const newItem = a.kind === "photo" ? `/items/new?photo=${a.id}` : `/items/new?model=${encodeURIComponent(modelRefOf(a))}`;

  return (
    <div className="card flex flex-col gap-3 p-4">
      <div className="flex gap-4">
        <AssetThumb asset={a} className="h-20 w-20" />
        <div className="min-w-0 flex-1">
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void renameAsset(a.id, name).then(() => setEditing(false));
              }}
            >
              <input autoFocus aria-label="Asset name" className="field py-1.5" maxLength={NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void renameAsset(a.id, name).then(() => setEditing(false))} />
            </form>
          ) : (
            <div className="truncate font-semibold">{a.name}</div>
          )}
          <div className="mt-0.5 text-xs text-muted">
            {a.kind === "photo" ? "Photo" : "3D model"} · {fmtBytes(a.bytes)} · {a.builtIn ? "Built in" : "Uploaded"}
            {a.synced && (
              <span className="ml-1.5 inline-flex items-center gap-1 text-emerald-300" title="Saved in the studio library">
                <Cloud className="h-3 w-3" /> In the library
              </span>
            )}
          </div>
          {a.kind === "model" && (
            <div className="mt-1 text-xs text-muted">{usedBy.length ? `Used by ${usedBy.join(", ")}` : "Not used by any item"}</div>
          )}
          {a.kind === "model" && a.bytes > MODEL_WARN_BYTES && (
            <div className="mt-1 flex items-center gap-1 text-xs text-amber-300">
              <TriangleAlert className="h-3.5 w-3.5" /> Large: phones may be slow. Shrink it with npm run shrink-model.
            </div>
          )}
        </div>
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <Link href={newItem} className="btn-ghost px-3 py-1.5 text-xs">
          <Plus className="h-3.5 w-3.5" /> New item from this
        </Link>
        {!a.builtIn && (
          <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setEditing(true)}>
            <Pencil className="h-3.5 w-3.5" /> Rename
          </button>
        )}
        {!a.builtIn &&
          (confirm ? (
            <span className="flex items-center gap-2 text-xs">
              {usedBy.length ? (
                <span className="text-red-300">Used by {usedBy.length === 1 ? "an item" : `${usedBy.length} items`}. Pick another model for {usedBy.length === 1 ? "it" : "them"} first.</span>
              ) : (
                <>
                  <span className="text-red-300">{a.synced ? "Delete from the library and every laptop?" : "Delete from this browser?"}</span>
                  <button type="button" className="font-semibold text-red-300 hover:underline" onClick={() => void deleteAsset(a.id)}>
                    Delete
                  </button>
                </>
              )}
              <button type="button" className="text-muted hover:underline" onClick={() => setConfirm(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" className="ml-auto rounded-lg p-1.5 text-muted hover:text-red-400" aria-label={`Delete ${a.name}`} onClick={() => setConfirm(true)}>
              <Trash2 className="h-4 w-4" />
            </button>
          ))}
      </div>
    </div>
  );
}
