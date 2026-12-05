"use client";

import { useRouter } from "next/navigation";
import { TopBar } from "@/components/TopBar";
import { ItemForm } from "@/components/ItemForm";
import { createItem } from "@/lib/store";
import { emptyItem } from "@/lib/items";

export default function NewItemPage() {
  const router = useRouter();
  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Items", href: "/items" }, { label: "New item" }]} />
      <main className="mx-auto max-w-5xl px-6 py-8 lg:px-10">
        <h1 className="text-3xl font-bold tracking-tight">New item from photo</h1>
        <p className="mt-1 max-w-2xl text-muted">Photo, real size and price. The vendor checks it before planners can use it, so a wrong model or size never reaches a client.</p>
        <section className="card mt-6 p-6">
          <ItemForm
            initial={emptyItem()}
            submitLabel="Save and send for review"
            note="New items start as “Waiting for review”. Approve them on the next page once the vendor confirms the model and size."
            onSubmit={(f) => {
              const it = createItem({ ...f, note: "" });
              router.push(`/items/${it.id}`);
            }}
            onCancel={() => router.push("/items")}
          />
        </section>
      </main>
    </>
  );
}
