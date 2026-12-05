"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { TopBar } from "@/components/TopBar";
import { ItemForm } from "@/components/ItemForm";
import { createItem } from "@/lib/store";
import { emptyItem, type ItemFields } from "@/lib/items";
import { ASSET_ID_RE, isModelRef } from "@/lib/assets";

export default function NewItemPage() {
  const router = useRouter();
  const [initial, setInitial] = useState<ItemFields | null>(null);

  // "New item from this" on the Assets page opens /items/new?photo=<id> or ?model=<reference>
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const photo = q.get("photo");
    const model = q.get("model");
    const base = { ...emptyItem(), modelUrl: model && isModelRef(model) ? model : null };
    if (!photo || !ASSET_ID_RE.test(photo)) return setInitial(base);
    let live = true;
    void import("@/lib/asset-store")
      .then(({ photoDataUrl }) => photoDataUrl(photo))
      .then((dataUrl) => live && setInitial({ ...base, photo: dataUrl }))
      .catch(() => live && setInitial(base));
    return () => {
      live = false;
    };
  }, []);

  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Items", href: "/items" }, { label: "New item" }]} />
      <main className="mx-auto max-w-5xl px-6 py-8 lg:px-10">
        <h1 className="text-3xl font-bold tracking-tight">New item from photo</h1>
        <p className="mt-1 max-w-2xl text-muted">Photo, real size and price. The vendor checks it before planners can use it, so a wrong model or size never reaches a client.</p>
        <section className="card mt-6 p-6">
          {initial ? (
            <ItemForm
              initial={initial}
              submitLabel="Save and send for review"
              note="New items start as “Waiting for review”. Approve them on the next page once the vendor confirms the model and size."
              onSubmit={(f) => {
                const it = createItem({ ...f, note: "" });
                router.push(`/items/${it.id}`);
              }}
              onCancel={() => router.push("/items")}
            />
          ) : (
            <p className="text-sm text-muted">Loading…</p>
          )}
        </section>
      </main>
    </>
  );
}
