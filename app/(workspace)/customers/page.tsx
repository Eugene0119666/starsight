"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { TopBar } from "@/components/TopBar";
import { Swatches, fmtDate } from "@/components/EventCards";
import { eventStatus, useDB } from "@/lib/store";
import { rm, totals } from "@/lib/budget";

export default function CustomersPage() {
  const db = useDB();
  const rows = db.events.map((e) => ({ e, t: totals(e, db.items) }));
  const all = rows.reduce(
    (s, { e, t }) => ({ budget: s.budget + (e.budget ?? 0), total: s.total + t.total, confirmed: s.confirmed + t.confirmed }),
    { budget: 0, total: 0, confirmed: 0 },
  );

  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Customers" }]} />
      <main className="mx-auto max-w-6xl px-6 py-8 lg:px-10">
        <h1 className="text-3xl font-bold tracking-tight">Customers</h1>
        <p className="mt-1 text-muted">Every event’s plan against what the client can spend.</p>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <Card label="Client budgets" value={rm(all.budget)} />
          <Card label="Planned spend" value={rm(all.total)} />
          <Card label="Confirmed with vendors" value={rm(all.confirmed)} />
        </div>

        <div className="card mt-5 overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-sage-tint text-left text-xs text-muted">
              <tr>
                <th className="px-5 py-2.5 font-semibold">Event</th>
                <th className="px-5 py-2.5 font-semibold">Date</th>
                <th className="px-5 py-2.5 text-right font-semibold">Budget</th>
                <th className="px-5 py-2.5 text-right font-semibold">Planned</th>
                <th className="w-48 px-5 py-2.5 font-semibold">Use of budget</th>
                <th className="px-5 py-2.5 font-semibold">Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ e, t }) => {
                const pct = t.usage === null ? null : Math.round(t.usage * 100);
                return (
                  <tr key={e.id} className="border-t border-line">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <Swatches colors={e.palette} className="h-4 w-4" />
                        <span className="font-semibold">{e.couple || "Untitled event"}</span>
                      </div>
                    </td>
                    <td className="px-5 py-3 text-muted">{fmtDate(e.date)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{rm(e.budget)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{e.lines.length ? rm(t.total) : <span className="text-muted">Not started</span>}</td>
                    <td className="px-5 py-3">
                      {pct === null || !e.lines.length ? (
                        <span className="text-muted">—</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
                            <div className={`h-full rounded-full ${pct > 100 ? "bg-red-400" : "bg-sage"}`} style={{ width: `${Math.min(100, pct)}%` }} />
                          </div>
                          <span className={`w-10 text-right text-xs tabular-nums ${pct > 100 ? "text-red-400" : "text-muted"}`}>{pct}%</span>
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3 text-muted">{eventStatus(e)}</td>
                    <td className="px-5 py-3">
                      <Link href={`/budgets?event=${encodeURIComponent(e.id)}`} className="text-muted hover:text-forest" aria-label="Open cost summary">
                        <ArrowUpRight className="h-4 w-4" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </main>
    </>
  );
}

function Card({ label, value }: { label: string; value: string }) {
  return (
    <div className="card p-5">
      <div className="text-sm text-muted">{label}</div>
      <div className="mt-2 text-3xl font-bold tracking-tight tabular-nums">{value}</div>
    </div>
  );
}
