"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Loader2, RefreshCw, Shield, TriangleAlert, Undo2 } from "lucide-react";
import { Hi3dConnect } from "@/components/Hi3dConnect";
import { TopBar } from "@/components/TopBar";
import type { Hi3dJobRecord } from "@/lib/auth/types";

const fmtTime = (ms: number) => new Date(ms).toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" });

export function AdminHi3dClient() {
  const [jobs, setJobs] = useState<Hi3dJobRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [onlyNeedsAction, setOnlyNeedsAction] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ text: string; bad: boolean } | null>(null);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/admin/jobs", { cache: "no-store" });
      if (!r.ok) throw new Error("Could not load Hi3D jobs.");
      const data = (await r.json()) as { jobs: Hi3dJobRecord[] };
      setJobs(data.jobs);
    } catch (e) {
      setBanner({ text: e instanceof Error ? e.message : "Could not load jobs.", bad: true });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const needsReconcile = (j: Hi3dJobRecord) =>
    (j.creditState === "reserved" && (j.providerStatus === "ambiguous" || j.providerStatus === "submitting")) ||
    (j.creditState === "settled" && j.providerStatus === "failed");

  const pendingCount = jobs.filter(needsReconcile).length;
  const shown = onlyNeedsAction ? jobs.filter(needsReconcile) : jobs;

  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Admin" }, { label: "Hi3D Connection" }]} badge="Admin" />
      <main className="mx-auto max-w-6xl px-6 py-8 lg:px-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2.5 text-3xl font-bold tracking-tight">
              <Shield className="h-7 w-7 text-forest" /> Admin · Hi3D Integration
            </h1>
            <p className="mt-1 max-w-2xl text-muted">
              Admin-only Hi3D MCP OAuth controls, provider account balance, and reconciliation for ambiguous or failed generation submissions.
            </p>
          </div>
          <button type="button" className="btn-ghost py-2 text-xs" disabled={loading} onClick={() => void loadJobs()}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh jobs
          </button>
        </div>

        <div className="mt-6">
          <Hi3dConnect onStatusChange={() => void loadJobs()} />
        </div>

        {banner && (
          <p className={`mt-5 rounded-xl border px-4 py-2.5 text-sm ${banner.bad ? "border-red-400/30 bg-red-500/10 text-red-200" : "border-emerald-400/30 bg-emerald-500/10 text-emerald-200"}`}>
            {banner.text}
          </p>
        )}

        <section className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold">Generation jobs & reconciliation</h2>
              <p className="text-xs text-muted">
                Ambiguous submissions keep planner credits reserved to prevent overspending or duplicate Hi3D charges until an admin settles or releases them.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={onlyNeedsAction}
                onChange={(e) => setOnlyNeedsAction(e.target.checked)}
                className="accent-[#c27650]"
              />
              Needs reconciliation only ({pendingCount})
            </label>
          </div>

          <div className="card mt-3 overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-sage-tint text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">User</th>
                  <th className="px-4 py-2.5 font-semibold">Item / IDs</th>
                  <th className="px-4 py-2.5 font-semibold">Provider</th>
                  <th className="px-4 py-2.5 font-semibold">Credits</th>
                  <th className="px-4 py-2.5 font-semibold">Updated</th>
                  <th className="px-4 py-2.5 font-semibold">Reconcile</th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-muted">
                      {loading ? "Loading jobs…" : onlyNeedsAction ? "No jobs currently need reconciliation." : "No Hi3D jobs recorded yet."}
                    </td>
                  </tr>
                ) : (
                  shown.map((j) => {
                    const actionable = needsReconcile(j);
                    return (
                      <tr key={j.id} className="border-t border-line align-top">
                        <td className="px-4 py-3 text-xs">
                          <div className="font-semibold">{j.userName || j.userId}</div>
                          <div className="text-muted">{j.userEmail}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold">{j.itemName || "3D generation"}</div>
                          <div className="font-mono text-[11px] text-muted">
                            Job {j.id} · Quote {j.quoteId}
                            {j.providerTaskId ? ` · Task ${j.providerTaskId}` : ""}
                          </div>
                          {j.lastError && <div className="mt-1 text-xs text-amber-200">{j.lastError}</div>}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`font-semibold capitalize ${j.providerStatus === "ambiguous" ? "text-amber-300" : j.providerStatus === "failed" ? "text-red-300" : j.providerStatus === "done" ? "text-emerald-300" : "text-ink"}`}>
                            {j.providerStatus}
                          </span>
                          <div className="text-xs capitalize text-muted">Ledger: {j.creditState}</div>
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          <div>Quoted: {j.creditsQuoted}</div>
                          {j.creditsReserved > 0 && <div className="text-amber-300">Reserved: {j.creditsReserved}</div>}
                          {j.creditsSettled > 0 && <div className="text-emerald-300">Settled: {j.creditsSettled}</div>}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted">{fmtTime(j.updatedAt)}</td>
                        <td className="px-4 py-3">
                          {actionable ? (
                            activeJobId === j.id ? (
                              <ReconcileForm
                                job={j}
                                onDone={async (msg) => {
                                  setActiveJobId(null);
                                  setBanner({ text: msg, bad: false });
                                  await loadJobs();
                                }}
                                onCancel={() => setActiveJobId(null)}
                              />
                            ) : (
                              <button type="button" className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setActiveJobId(j.id)}>
                                <TriangleAlert className="h-3.5 w-3.5 text-amber-300" /> Reconcile
                              </button>
                            )
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </>
  );
}

function ReconcileForm({
  job,
  onDone,
  onCancel,
}: {
  job: Hi3dJobRecord;
  onDone: (msg: string) => Promise<void>;
  onCancel: () => void;
}) {
  const isReserved = job.creditState === "reserved";
  const [action, setAction] = useState<"settle" | "release" | "refund">(isReserved ? "release" : "refund");
  const [providerTaskId, setProviderTaskId] = useState(job.providerTaskId ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) return setErr("Provide a reconciliation reason (at least 3 characters).");
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/admin/jobs/${encodeURIComponent(job.id)}/reconcile`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          reason: reason.trim(),
          ...(action === "settle" && providerTaskId.trim() ? { providerTaskId: providerTaskId.trim() } : {}),
        }),
      });
      const body = (await r.json().catch(() => null)) as { message?: string } | null;
      if (!r.ok) throw new Error(body?.message ?? "Reconciliation failed.");
      await onDone(`Reconciled job ${job.id} (${action}).`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not reconcile job.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="w-72 space-y-2 rounded-xl border border-line bg-canvas p-3 text-xs">
      <div className="flex flex-wrap gap-1.5">
        {isReserved ? (
          <>
            <button
              type="button"
              onClick={() => setAction("release")}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold ${action === "release" ? "border-sage bg-sage-soft text-ink" : "border-line text-muted"}`}
            >
              <Undo2 className="h-3 w-3" /> Release hold
            </button>
            <button
              type="button"
              onClick={() => setAction("settle")}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold ${action === "settle" ? "border-sage bg-sage-soft text-ink" : "border-line text-muted"}`}
            >
              <CheckCircle2 className="h-3 w-3" /> Settle charged
            </button>
          </>
        ) : (
          <span className="font-semibold text-forest">Refund settled failed job ({job.creditsSettled} credits)</span>
        )}
      </div>
      {action === "settle" && (
        <input
          className="field py-1.5 text-xs"
          value={providerTaskId}
          onChange={(e) => setProviderTaskId(e.target.value)}
          placeholder="Optional Hi3D task ID"
          aria-label="Provider task ID"
        />
      )}
      <input
        className="field py-1.5 text-xs"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Audit reason (verified in Hi3D console)"
        aria-label="Reconciliation reason"
      />
      {err && <p className="text-red-400">{err}</p>}
      <div className="flex justify-end gap-1.5">
        <button type="button" className="btn-ghost px-2.5 py-1 text-xs" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="submit" className="btn-primary px-3 py-1 text-xs" disabled={busy}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Apply
        </button>
      </div>
    </form>
  );
}
