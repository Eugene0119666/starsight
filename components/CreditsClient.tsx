"use client";

import Link from "next/link";
import { SIGNUP_CREDITS } from "@/lib/billing";
import { useCallback, useEffect, useState } from "react";
import { Coins, RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { TopBar } from "@/components/TopBar";
import type { CreditLedgerEntry, CreditSummary, Hi3dJobRecord } from "@/lib/auth/types";
import { hi3d } from "@/lib/hi3d/client";

const fmtTime = (ms: number) => new Date(ms).toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" });

const JOB_TONE: Record<string, string> = {
  done: "text-emerald-300",
  running: "text-forest",
  submitting: "text-muted",
  ambiguous: "text-amber-300",
  failed: "text-red-300",
  rejected: "text-muted",
};

const LEDGER_LABEL: Record<string, string> = {
  grant: "Admin grant",
  reduce: "Admin reduction",
  reserve: "Reserved",
  settle: "Settled",
  release: "Released",
  ambiguous_hold: "Ambiguous hold",
  reconcile_settle: "Reconciled (settled)",
  reconcile_release: "Reconciled (released)",
  refund: "Refunded",
};

export function CreditsClient() {
  const { credits: initialCredits, refreshCredits } = useAuth();
  const [credits, setCredits] = useState<CreditSummary>(initialCredits);
  const [jobs, setJobs] = useState<Hi3dJobRecord[]>([]);
  const [ledger, setLedger] = useState<CreditLedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const data = await hi3d.myCredits();
      setCredits(data.credits);
      setJobs(data.jobs);
      setLedger(data.ledger);
      void refreshCredits();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load your credit history.");
    } finally {
      setLoading(false);
    }
  }, [refreshCredits]);

  useEffect(() => {
    void load();
  }, [load]);

  const fmtDelta = (n: number) => (n > 0 ? `+${n}` : String(n));

  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Credits" }]} />
      <main className="mx-auto max-w-6xl px-6 py-8 lg:px-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2.5 text-3xl font-bold tracking-tight">
              <Coins className="h-7 w-7 text-forest" /> Generation credits
            </h1>
            <p className="mt-1 max-w-2xl text-muted">
              Your internal StarSight 3D generation quota, active holds, and transition history.
            </p>
          </div>
          <button type="button" className="btn-ghost py-2 text-xs" disabled={loading} onClick={() => void load()}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Available now" value={credits.available} tone="accent" />
          <StatCard label="Reserved (pending)" value={credits.reserved} tone={credits.reserved > 0 ? "warn" : undefined} />
          <StatCard label="Used (settled)" value={credits.used} />
          <StatCard label="Net allocation" value={credits.allowance} />
        </div>

        <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-line bg-card px-4 py-3.5 text-xs leading-relaxed text-muted">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-forest" />
          <span>
            <strong>How credits work:</strong> New planners start on the Free plan with {SIGNUP_CREDITS} credits. Your StarSight admin can change your plan or add credits (see <Link href="/billing" className="font-semibold text-forest underline">Plans & credits</Link>). Credits are held against the live price before a model is made, charged once it is accepted, and returned if it fails without a charge.
          </span>
        </div>

        {err && <p className="mt-4 text-sm text-red-400">{err}</p>}

        {jobs.some((j) => j.providerStatus === "ambiguous") && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <span>
              One or more submissions did not receive a clear confirmation from the 3D generator. Those credits remain reserved while an admin verifies and reconciles the job.
            </span>
          </div>
        )}

        <section className="mt-8">
          <h2 className="text-lg font-bold">Generation history</h2>
          <div className="card mt-3 overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-sage-tint text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Item / Job</th>
                  <th className="px-4 py-2.5 font-semibold">Provider status</th>
                  <th className="px-4 py-2.5 font-semibold">Credit state</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Quoted</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Reserved</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Settled</th>
                  <th className="px-4 py-2.5 font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody>
                {jobs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-muted">
                      {loading ? "Loading generation history…" : "No 3D generation jobs yet."}
                    </td>
                  </tr>
                ) : (
                  jobs.map((j) => (
                    <tr key={j.id} className="border-t border-line">
                      <td className="px-4 py-3">
                        <div className="font-semibold">{j.itemName || "3D model generation"}</div>
                        <div className="font-mono text-[11px] text-muted">
                          {j.providerTaskId ? `Task ${j.providerTaskId}` : `Quote ${j.quoteId}`}
                        </div>
                        {j.lastError && <div className="mt-0.5 text-xs text-red-300">{j.lastError}</div>}
                      </td>
                      <td className={`px-4 py-3 font-semibold capitalize ${JOB_TONE[j.providerStatus] ?? "text-ink"}`}>
                        {j.providerStatus}
                      </td>
                      <td className="px-4 py-3 capitalize text-muted">{j.creditState}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{j.creditsQuoted}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{j.creditsReserved}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{j.creditsSettled}</td>
                      <td className="px-4 py-3 text-xs text-muted">{fmtTime(j.updatedAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-8">
          <h2 className="text-lg font-bold">Credit ledger</h2>
          <div className="card mt-3 overflow-x-auto">
            <table className="w-full min-w-[740px] text-sm">
              <thead className="bg-sage-tint text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Event</th>
                  <th className="px-4 py-2.5 font-semibold">Reason</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Allow Δ</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Res Δ</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Used Δ</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Available</th>
                  <th className="px-4 py-2.5 font-semibold">When</th>
                </tr>
              </thead>
              <tbody>
                {ledger.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-muted">
                      {loading ? "Loading ledger…" : "No credit transitions recorded yet."}
                    </td>
                  </tr>
                ) : (
                  ledger.map((l) => (
                    <tr key={l.id} className="border-t border-line">
                      <td className="px-4 py-3 font-semibold">{LEDGER_LABEL[l.eventType] ?? l.eventType}</td>
                      <td className="px-4 py-3 text-xs text-ink/85">
                        {l.reason.replace(/\bHi3[Dd]\b/g, "3D")}
                        {l.actorEmail && <div className="text-[11px] text-muted">By {l.actorEmail}</div>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{l.deltaAllowance ? fmtDelta(l.deltaAllowance) : "—"}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{l.deltaReserved ? fmtDelta(l.deltaReserved) : "—"}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{l.deltaUsed ? fmtDelta(l.deltaUsed) : "—"}</td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">{l.availableAfter}</td>
                      <td className="px-4 py-3 text-xs text-muted">{fmtTime(l.createdAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </>
  );
}

function StatCard({ label, value, tone }: { label: string; value: number; tone?: "accent" | "warn" }) {
  return (
    <div className="card p-5">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-1.5 text-3xl font-bold tabular-nums ${tone === "accent" ? "text-forest" : tone === "warn" ? "text-amber-300" : ""}`}>
        {value}
      </div>
    </div>
  );
}
