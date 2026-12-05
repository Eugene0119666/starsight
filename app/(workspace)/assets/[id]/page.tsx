"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { GLBItemForm } from "@/components/GLBItemForm";
import { TopBar } from "@/components/TopBar";
import { deleteItem, getItem, saveItem, useDB, useHydrated } from "@/lib/store";

export default function ItemPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const db = useDB();
  const hydrated = useHydrated();
  const item = getItem(db, id);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showReferences, setShowReferences] = useState(false);
  useEffect(() => { setShowReferences(new URLSearchParams(window.location.search).has("references")); }, []);
  if (!hydrated || !item) return <p className="p-6 text-muted">{hydrated ? "Item not found." : "Loading…"}</p>;
  const inUse = db.events.some((event) => event.placements.some((placement) => placement.itemId === id));

  return (
    <>
      <TopBar crumbs={[{ label: "Assets", href: "/assets" }, { label: item.name }]} />
      <main className="mx-auto max-w-lg px-6 py-8">
        <h1 className="text-3xl font-bold tracking-tight">{item.name}</h1>
        <section className="card mt-5 p-5">
          <GLBItemForm key={id} hi3dKey={item.id} showReferences={showReferences} initial={item} onSave={(fields) => {
            saveItem({ ...item, ...fields, status: "approved" });
            router.push("/assets");
          }} />
        </section>
        {confirmDelete ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
            <span>{inUse ? "Delete this item and remove it from its events?" : "Delete this item?"}</span>
            <button className="btn-ghost text-red-400" onClick={() => { deleteItem(id); router.push("/assets"); }}>Yes, delete</button>
            <button className="btn-ghost" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </div>
        ) : (
          <button className="btn-ghost mt-4 text-red-400" onClick={() => setConfirmDelete(true)}>Delete item</button>
        )}
      </main>
    </>
  );
}
