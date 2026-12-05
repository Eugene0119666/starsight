"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Coins, Loader2, Pencil, Plus, Shield, Trash2, TriangleAlert, Upload } from "lucide-react";
import { TopBar } from "@/components/TopBar";
import { Segmented } from "@/components/Segmented";
import { AssetThumb } from "@/components/AssetThumb";
import { useUpload } from "@/components/AssetPicker";
import { useAuth } from "@/components/AuthProvider";
import { deleteAsset, renameAsset, useAssets } from "@/lib/asset-store";
import { MODEL_WARN_BYTES, NAME_MAX, fmtBytes, itemsUsingModel, modelRefOf, type Asset, type AssetKind } from "@/lib/assets";
import { useDB } from "@/lib/store";

type Filter = "all" | AssetKind;

/**
 * Owner-scoped private asset library: photos and 3D models synced to the signed-in planner's account.
 * Private files remain private until explicitly referenced by a published client proposal.
 */
export default function AssetsPage() {
  const { user, credits } = useAuth();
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
            <p className="mt-1 max-w-2xl text-muted">Private photos and 3D models synced to your account. Add a file once, then pick it for any item or event across devices.</p>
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

        <section className="card mt-6 flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Coins className="h-4 w-4 text-forest" /> Your 3D generation quota
            </div>
            <p className="mt-1 text-xs text-muted">
              Available: <strong className="text-ink">{credits.available}</strong> · Reserved: <strong className="text-ink">{credits.reserved}</strong> · Used:{" "}
              <strong className="text-ink">{credits.used}</strong> (of {credits.allowance} allocated). Generate models from any item page using Hi3D’s live quote.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/credits" className="btn-ghost px-3 py-2 text-xs">
              View balance & history
            </Link>
            {user.role === "admin" && (
              <Link href="/admin/hi3d" className="btn-ghost px-3 py-2 text-xs">
                <Shield className="h-3.5 w-3.5 text-forest" /> Admin Hi3D settings
              </Link>
            )}
          </div>
        </section>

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
          Uploaded assets are stored privately for your signed-in account and synced across devices. Draft files never enter public storage; only 3D models explicitly referenced by a published proposal are published for the guest preview link.
        </p>
      </main>
    </>
  );
}

function AssetCard({ asset: a, usedBy }: { asset: Asset; usedBy: string[] }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(a.name);
  const [confirm, setConfirm] = useState(false);
  const [delErr, setDelErr] = useState<string | null>(null);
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
              <input
                autoFocus
                aria-label="Asset name"
                className="field py-1.5"
                maxLength={NAME_MAX}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => void renameAsset(a.id, name).then(() => setEditing(false))}
              />
            </form>
          ) : (
            <div className="truncate font-semibold">{a.name}</div>
          )}
          <div className="mt-0.5 text-xs text-muted">
            {a.kind === "photo" ? "Photo" : "3D model"} · {fmtBytes(a.bytes)} · {a.builtIn ? "Built in" : "Private upload"}
          </div>
          {a.kind === "model" && <div className="mt-1 text-xs text-muted">{usedBy.length ? `Used by ${usedBy.join(", ")}` : "Not used by any item"}</div>}
          {a.kind === "model" && a.bytes > MODEL_WARN_BYTES && (
            <div className="mt-1 flex items-center gap-1 text-xs text-amber-300">
              <TriangleAlert className="h-3.5 w-3.5" /> Large: phones may be slow. Shrink it with npm run shrink-model.
            </div>
          )}
          {delErr && <p className="mt-1 text-xs text-red-400">{delErr}</p>}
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
                <span className="text-red-300">
                  Used by {usedBy.length === 1 ? "an item" : `${usedBy.length} items`}. Pick another model for {usedBy.length === 1 ? "it" : "them"} first.
                </span>
              ) : (
                <>
                  <span className="text-red-300">Delete from your account?</span>
                  <button
                    type="button"
                    className="font-semibold text-red-300 hover:underline"
                    onClick={() =>
                      void deleteAsset(a.id).catch((e) => {
                        setDelErr(e instanceof Error ? e.message : "Could not delete.");
                        setConfirm(false);
                      })
                    }
                  >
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
