"use client";

import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { TopBar } from "@/components/TopBar";
import { useDB } from "@/lib/store";
import { rm, totals } from "@/lib/budget";

export default function BudgetsPage() {
  const db = useDB();
  const id = useSearchParams().get("event");
  const event = db.events.find((entry) => entry.id === id);
  if (!event) return <><TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Cost summary" }]} /><main className="mx-auto max-w-5xl px-6 py-8"><h1 className="text-3xl font-bold">Cost summary</h1><p className="mt-2 text-muted">Choose a customer to view their event costing.</p><Link className="mt-4 inline-block font-semibold text-forest" href="/customers">Back to customers</Link></main></>;
  const total = totals(event, db.items);
  return <><TopBar crumbs={[{ label: "Customers", href: "/customers" }, { label: "Cost summary" }]} /><main className="mx-auto max-w-5xl px-6 py-8"><h1 className="text-3xl font-bold">{event.couple || "Untitled event"} · Cost summary</h1><p className="mt-2 text-muted">Event budget and planned costs</p><div className="mt-6 grid gap-4 sm:grid-cols-3"><div className="card p-5"><p className="text-sm text-muted">Client budget</p><p className="mt-2 text-2xl font-bold">{rm(event.budget)}</p></div><div className="card p-5"><p className="text-sm text-muted">Planned spend</p><p className="mt-2 text-2xl font-bold">{rm(total.total)}</p></div><div className="card p-5"><p className="text-sm text-muted">Remaining</p><p className="mt-2 text-2xl font-bold">{rm(total.remaining)}</p></div></div><div className="card mt-5 divide-y divide-line">{event.lines.map(line=><div className="flex justify-between gap-4 px-5 py-4" key={line.id}><div><p className="font-semibold">{line.item || line.category}</p><p className="text-sm text-muted">{line.category} · {line.qty} × {rm(line.unitCost)}</p></div><p className="font-semibold">{rm(line.qty*line.unitCost)}</p></div>)}{total.items > 0 && <div className="flex justify-between px-5 py-4"><span>Selected catalogue items</span><strong>{rm(total.items)}</strong></div>}</div></main></>;
}
