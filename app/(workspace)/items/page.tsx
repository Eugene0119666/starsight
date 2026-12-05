"use client";

import Link from "next/link";
import { useState } from "react";
import { Plus } from "lucide-react";
import { TopBar } from "@/components/TopBar";
import { Segmented } from "@/components/Segmented";
import { ITEM_STATUS, ItemThumb, sizeText } from "@/components/ItemThumb";
import { useDB } from "@/lib/store";
import { fmtSen } from "@/lib/quote";
import type { ItemStatus } from "@/lib/types";

type Filter = "all" | ItemStatus;
const FILTERS: { v: Filter; label: string }[] = [
  { v: "all", label: "All" },
  { v: "review", label: "Waiting" },
  { v: "approved", label: "Approved" },
  { v: "needs-model", label: "Needs model" },
  { v: "rejected", label: "Rejected" },
];

export default function ItemsPage() {
  const db = useDB();
  const [filter, setFilter] = useState<Filter>("all");
  const usedIn = (id: string) => db.events.filter((e) => e.placements.some((p) => p.itemId === id)).length;
  const shown = db.items.filter((i) => filter === "all" || i.status === filter);
  const count = (f: Filter) => (f === "all" ? db.items.length : db.items.filter((i) => i.status === f).length);

  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Items" }]} />
      <main className="mx-auto max-w-6xl px-6 py-8 lg:px-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Vendor items</h1>
            <p className="mt-1 text-muted">Real pieces from your vendors. Only approved items can be placed in an event.</p>
          </div>
          <Link href="/items/new" className="btn-primary">
            <Plus className="h-4 w-4" /> New item from photo
          </Link>
        </div>

        <div className="mt-6">
          <Segmented<Filter> value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ v: f.v, label: `${f.label} (${count(f.v)})` }))} />
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((it) => {
            const n = usedIn(it.id);
            return (
              <Link key={it.id} href={`/items/${it.id}`} className="card flex gap-4 p-4 transition hover:border-sage/50">
                <ItemThumb item={it} className="h-20 w-20" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{it.name}</div>
                  <div className="truncate text-sm text-muted">{it.vendor}</div>
                  <div className="mt-1 text-xs text-muted">{sizeText(it)}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs">
                    <span className="font-semibold tabular-nums">
                      {fmtSen(it.priceSen)} <span className="font-normal text-muted">{it.priceUnit === "rent" ? "rent" : "sale"}</span>
                    </span>
                    <span className={ITEM_STATUS[it.status].tone}>{ITEM_STATUS[it.status].label}</span>
                    {n > 0 && <span className="text-muted">In {n} event{n === 1 ? "" : "s"}</span>}
                  </div>
                </div>
              </Link>
            );
          })}
          {shown.length === 0 && <p className="text-sm text-muted">Nothing here.</p>}
        </div>
      </main>
    </>
  );
}
