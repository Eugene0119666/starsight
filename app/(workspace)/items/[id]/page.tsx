"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, Box, CheckCircle2, Pencil, RefreshCw, Trash2, XCircle } from "lucide-react";
import { TopBar } from "@/components/TopBar";
import { ItemForm } from "@/components/ItemForm";
import { ModelCheck } from "@/components/ModelCheck";
import { Hi3dMakeModel, itemSubject } from "@/components/Hi3dMakeModel";
import { ITEM_STATUS, ItemThumb, sizeText } from "@/components/ItemThumb";
import { Swatches } from "@/components/EventCards";
import { deleteItem, getItem, saveItem, useDB, useHydrated } from "@/lib/store";
import { findModel, useAssets } from "@/lib/asset-store";
import { needsReReview, type ItemFields } from "@/lib/items";
import { fmtSen } from "@/lib/quote";
import type { ItemStatus } from "@/lib/types";

export default function ItemPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const db = useDB();
  const hydrated = useHydrated();
  const lib = useAssets();
  const it = getItem(db, id);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (!hydrated) return <div className="p-10 text-sm text-muted">Loading…</div>;
  if (!it)
    return (
      <div className="p-10">
        <p className="text-muted">This item doesn’t exist in this browser.</p>
        <Link href="/items" className="btn-ghost mt-4">
          Back to items
        </Link>
      </div>
    );

  const events = db.events.filter((e) => e.placements.some((p) => p.itemId === it.id));
  const reviewNote = note ?? it.note;
  const setStatus = (status: ItemStatus) => saveItem({ ...it, status, note: reviewNote.trim().slice(0, 500), reviewedAt: Date.now() });

  const saveEdit = (f: ItemFields) => {
    const back = it.status === "approved" && needsReReview(it, f);
    saveItem({ ...it, ...f, ...(back ? { status: "review" as const, reviewedAt: null } : {}) });
    setEditing(false);
  };

  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Items", href: "/items" }, { label: it.name }]} />
      <main className="mx-auto max-w-5xl px-6 py-6 lg:px-10">
        <Link href="/items" className="inline-flex items-center gap-1.5 text-sm font-semibold text-forest hover:underline">
          <ArrowLeft className="h-4 w-4" /> Items
        </Link>

        {editing ? (
          <section className="card mt-4 p-6">
            <h1 className="text-xl font-bold">Edit {it.name}</h1>
            <div className="mt-5">
              <ItemForm
                initial={it}
                submitLabel="Save changes"
                note={it.status === "approved" ? "Changing the size or price sends this item back for review, so planners do not quote an old figure." : undefined}
                onSubmit={saveEdit}
                onCancel={() => setEditing(false)}
              />
            </div>
          </section>
        ) : (
          <div className="mt-4 grid gap-5 lg:grid-cols-[1fr_320px]">
            <section className="card p-6">
              <div className="flex flex-col gap-5 sm:flex-row">
                <ItemThumb item={it} className="h-44 w-44" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h1 className="text-2xl font-bold tracking-tight">{it.name}</h1>
                      <p className="text-sm text-muted">
                        {it.vendor} · {it.category}
                      </p>
                    </div>
                    <span className={`pill ${ITEM_STATUS[it.status].tone}`}>{ITEM_STATUS[it.status].label}</span>
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <dt className="text-xs text-muted">Real size</dt>
                      <dd className="font-semibold">{sizeText(it)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">Price</dt>
                      <dd className="font-semibold">
                        {fmtSen(it.priceSen)} <span className="font-normal text-muted">{it.priceUnit === "rent" ? "per rental" : "to buy"}</span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">Colours</dt>
                      <dd className="mt-1">{it.colours.length ? <Swatches colors={it.colours} className="h-5 w-5" /> : <span className="text-muted">—</span>}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">3D model</dt>
                      <dd className="flex items-center gap-1.5 font-mono text-xs">
                        <Box className="h-3.5 w-3.5 text-muted" /> {it.modelUrl ? <span className="font-sans">{findModel(lib, it.modelUrl)?.name ?? it.modelUrl}</span> : <span className="font-sans text-muted">Not added yet</span>}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
              {it.modelUrl && <ModelCheck item={it} />}
              <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-4">
                <button className="btn-ghost py-2" onClick={() => setEditing(true)}>
                  <Pencil className="h-4 w-4" /> Edit
                </button>
                {confirmDelete ? (
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-red-300">{events.length ? `Also removes it from ${events.length} event${events.length === 1 ? "" : "s"}. Delete?` : "Delete this item?"}</span>
                    <button
                      className="btn-ghost py-2 text-red-300"
                      onClick={() => {
                        deleteItem(it.id);
                        router.push("/items");
                      }}
                    >
                      Yes, delete
                    </button>
                    <button className="btn-ghost py-2" onClick={() => setConfirmDelete(false)}>
                      Keep
                    </button>
                  </span>
                ) : (
                  <button className="btn-ghost py-2 hover:text-red-400" onClick={() => setConfirmDelete(true)}>
                    <Trash2 className="h-4 w-4" /> Delete
                  </button>
                )}
              </div>
            </section>

            <aside className="space-y-4">
              <section className="card p-5">
                <h2 className="text-sm font-semibold">Vendor check</h2>
                <p className="mt-0.5 text-xs text-muted">Does the 3D model look like the real item, and are the size and price right?</p>
                <textarea
                  rows={3}
                  maxLength={500}
                  className="field mt-3 resize-y text-sm"
                  placeholder="Note, e.g. legs too thin in the model"
                  value={reviewNote}
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className="mt-3 grid gap-2">
                  <button className="btn-primary justify-center" onClick={() => setStatus("approved")} disabled={it.status === "approved"}>
                    <CheckCircle2 className="h-4 w-4" /> Approve
                  </button>
                  <button className="btn-ghost justify-center" onClick={() => setStatus("needs-model")}>
                    <RefreshCw className="h-4 w-4" /> Needs a new model
                  </button>
                  <button className="btn-ghost justify-center hover:text-red-400" onClick={() => setStatus("rejected")}>
                    <XCircle className="h-4 w-4" /> Reject
                  </button>
                </div>
                {it.reviewedAt && (
                  <p className="mt-3 text-xs text-muted">Last checked {new Date(it.reviewedAt).toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" })}</p>
                )}
              </section>

              <Hi3dMakeModel subject={itemSubject(it)} onModel={(modelUrl) => saveItem({ ...it, modelUrl, status: "review", reviewedAt: null })} />

              <section className="card p-5">
                <h2 className="text-sm font-semibold">Used in</h2>
                {events.length === 0 ? (
                  <p className="mt-1 text-sm text-muted">Not placed in any event yet.</p>
                ) : (
                  <ul className="mt-2 space-y-1 text-sm">
                    {events.map((e) => (
                      <li key={e.id}>
                        <Link href={`/events/${e.id}`} className="text-forest hover:underline">
                          {e.couple || "Untitled event"}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </aside>
          </div>
        )}
      </main>
    </>
  );
}
