"use client";

import { useCallback, useEffect, useState } from "react";
import { Ban, CheckCircle2, Coins, Loader2, RefreshCw, Shield, Users } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { TopBar } from "@/components/TopBar";
import type { AdminUserSummary, CreditLedgerEntry, Hi3dJobRecord, UserRole, UserStatus } from "@/lib/auth/types";
import { PLANS, planOf, type PlanId } from "@/lib/billing";

const fmtTime = (ms: number) => new Date(ms).toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" });

export function AdminUsersClient() {
  const { user: me, refreshCredits } = useAuth();
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [jobs, setJobs] = useState<Hi3dJobRecord[]>([]);
  const [ledger, setLedger] = useState<CreditLedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ text: string; bad: boolean } | null>(null);
  const [editingCreditsFor, setEditingCreditsFor] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/admin/users", { cache: "no-store" });
      if (!r.ok) {
        const b = (await r.json().catch(() => null)) as { message?: string } | null;
        throw new Error(b?.message ?? "Could not load users.");
      }
      const data = (await r.json()) as {
        users: AdminUserSummary[];
        jobs: Hi3dJobRecord[];
        ledger: CreditLedgerEntry[];
      };
      setUsers(data.users);
      setJobs(data.jobs);
      setLedger(data.ledger);
    } catch (e) {
      setBanner({ text: e instanceof Error ? e.message : "Failed to load admin data.", bad: true });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const activeAdminCount = users.filter((u) => u.role === "admin" && u.status === "active").length;
  const totals = users.reduce(
    (acc, u) => ({
      allowance: acc.allowance + u.credits.allowance,
      available: acc.available + u.credits.available,
      reserved: acc.reserved + u.credits.reserved,
      used: acc.used + u.credits.used,
    }),
    { allowance: 0, available: 0, reserved: 0, used: 0 },
  );

  const patchUser = async (target: AdminUserSummary, patch: { role?: UserRole; status?: UserStatus }) => {
    setBusyId(target.id);
    setBanner(null);
    try {
      const r = await fetch(`/api/admin/users/${encodeURIComponent(target.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const body = (await r.json().catch(() => null)) as { message?: string } | null;
      if (!r.ok) throw new Error(body?.message ?? "Update failed.");
      setBanner({ text: `Updated ${target.email}.`, bad: false });
      await load();
    } catch (e) {
      setBanner({ text: e instanceof Error ? e.message : "Could not update user.", bad: true });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <TopBar crumbs={[{ label: "Admin console", href: "/admin/users" }, { label: "Users & credits" }]} badge="Admin" />
      <main className="mx-auto max-w-6xl px-6 py-8 lg:px-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2.5 text-3xl font-bold tracking-tight">
              <Users className="h-7 w-7 text-forest" /> Users & credits
            </h1>
            <p className="mt-1 max-w-2xl text-muted">
              Manage planner & admin access, suspend accounts (revoking active sessions immediately), and grant or reduce internal StarSight generation budgets with recorded reasons.
            </p>
          </div>
          <button type="button" className="btn-ghost py-2 text-xs" disabled={loading} onClick={() => void load()}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Accounts" value={`${users.length} (${activeAdminCount} active admin${activeAdminCount === 1 ? "" : "s"})`} />
          <Stat label="Total available quotas" value={String(totals.available)} />
          <Stat label="Total reserved" value={String(totals.reserved)} />
          <Stat label="Total settled (used)" value={String(totals.used)} />
        </div>

        {banner && (
          <p className={`mt-4 rounded-xl border px-4 py-2.5 text-sm ${banner.bad ? "border-red-400/30 bg-red-500/10 text-red-200" : "border-emerald-400/30 bg-emerald-500/10 text-emerald-200"}`}>
            {banner.text}
          </p>
        )}

        <section className="mt-6">
          <h2 className="text-lg font-bold">Users & internal credit accounts</h2>
          <div className="card mt-3 overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead className="bg-sage-tint text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">User</th>
                  <th className="px-4 py-2.5 font-semibold">Role</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold">Plan</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Allocation</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Available</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Reserved</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Used</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Jobs</th>
                  <th className="px-4 py-2.5 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-6 text-center text-muted">
                      {loading ? "Loading users…" : "No users registered yet."}
                    </td>
                  </tr>
                ) : (
                  users.map((u) => {
                    const isSoleActiveAdmin = u.role === "admin" && u.status === "active" && activeAdminCount <= 1;
                    const busy = busyId === u.id;
                    return (
                      <tr key={u.id} className="border-t border-line align-top">
                        <td className="px-4 py-3">
                          <div className="font-semibold">
                            {u.name} {u.id === me.id && <span className="text-xs font-normal text-forest">(you)</span>}
                          </div>
                          <div className="text-xs text-muted">{u.email}</div>
                          <div className="mt-0.5 text-[11px] text-muted">Last login: {fmtTime(u.lastLoginAt)}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`pill ${u.role === "admin" ? "text-forest" : "text-muted"}`}>{u.role}</span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`text-xs font-semibold capitalize ${u.status === "active" ? "text-emerald-300" : "text-red-300"}`}>
                            {u.status}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <PlanPicker
                            user={u}
                            busy={busy}
                            onSet={async (plan, addCredits) => {
                              setBusyId(u.id);
                              setBanner(null);
                              try {
                                const r = await fetch(`/api/admin/users/${encodeURIComponent(u.id)}/plan`, {
                                  method: "PUT",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ plan, addCredits }),
                                });
                                const b = (await r.json().catch(() => null)) as { message?: string } | null;
                                if (!r.ok) throw new Error(b?.message ?? "Could not change the plan.");
                                const p = planOf(plan);
                                setBanner({ text: `${u.email} is now on ${p.name}${addCredits && p.credits ? `, ${p.credits.toLocaleString("en-MY")} credits added` : ""}.`, bad: false });
                                await load();
                                if (u.id === me.id) void refreshCredits();
                              } catch (e) {
                                setBanner({ text: e instanceof Error ? e.message : "Could not change the plan.", bad: true });
                              } finally {
                                setBusyId(null);
                              }
                            }}
                          />
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">{u.credits.allowance}</td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-forest">{u.credits.available}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-amber-300">{u.credits.reserved}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{u.credits.used}</td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {u.jobCount}
                          {u.ambiguousJobCount > 0 && (
                            <div className="text-[11px] text-amber-300">{u.ambiguousJobCount} ambiguous</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              className="btn-ghost px-2.5 py-1 text-xs"
                              onClick={() => setEditingCreditsFor((cur) => (cur === u.id ? null : u.id))}
                            >
                              <Coins className="h-3.5 w-3.5 text-forest" /> Adjust quota
                            </button>
                            <button
                              type="button"
                              className="btn-ghost px-2.5 py-1 text-xs"
                              disabled={busy || (u.role === "admin" && isSoleActiveAdmin)}
                              title={isSoleActiveAdmin ? "Cannot demote the last active admin" : undefined}
                              onClick={() => void patchUser(u, { role: u.role === "admin" ? "planner" : "admin" })}
                            >
                              <Shield className="h-3.5 w-3.5" /> {u.role === "admin" ? "Make planner" : "Make admin"}
                            </button>
                            <button
                              type="button"
                              className={`btn-ghost px-2.5 py-1 text-xs ${u.status === "active" ? "hover:text-red-300" : "text-emerald-300"}`}
                              disabled={busy || (u.status === "active" && isSoleActiveAdmin)}
                              title={isSoleActiveAdmin ? "Cannot suspend the last active admin" : undefined}
                              onClick={() => void patchUser(u, { status: u.status === "active" ? "suspended" : "active" })}
                            >
                              {u.status === "active" ? <Ban className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                              {u.status === "active" ? "Suspend" : "Reactivate"}
                            </button>
                          </div>
                          {editingCreditsFor === u.id && (
                            <AdjustQuotaForm
                              user={u}
                              onDone={async (msg) => {
                                setEditingCreditsFor(null);
                                setBanner({ text: msg, bad: false });
                                await load();
                                if (u.id === me.id) void refreshCredits();
                              }}
                              onCancel={() => setEditingCreditsFor(null)}
                            />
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

        <section className="mt-8">
          <h2 className="text-lg font-bold">Recent generation jobs (all users)</h2>
          <div className="card mt-3 overflow-x-auto">
            <table className="w-full min-w-[780px] text-sm">
              <thead className="bg-sage-tint text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">User</th>
                  <th className="px-4 py-2.5 font-semibold">Item / Task</th>
                  <th className="px-4 py-2.5 font-semibold">Provider</th>
                  <th className="px-4 py-2.5 font-semibold">Ledger</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Quoted</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Reserved</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Settled</th>
                  <th className="px-4 py-2.5 font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody>
                {jobs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-muted">
                      No Hi3D jobs recorded yet.
                    </td>
                  </tr>
                ) : (
                  jobs.map((j) => (
                    <tr key={j.id} className="border-t border-line">
                      <td className="px-4 py-3 text-xs">
                        <div className="font-semibold">{j.userName || j.userId}</div>
                        <div className="text-muted">{j.userEmail}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold">{j.itemName || "3D generation"}</div>
                        <div className="font-mono text-[11px] text-muted">{j.providerTaskId || j.quoteId}</div>
                        {j.lastError && <div className="text-xs text-red-300">{j.lastError}</div>}
                      </td>
                      <td className="px-4 py-3 capitalize">{j.providerStatus}</td>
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
          <h2 className="text-lg font-bold">Audit ledger (grants, reductions, reservations & reconciliations)</h2>
          <div className="card mt-3 overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="bg-sage-tint text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">User</th>
                  <th className="px-4 py-2.5 font-semibold">Event</th>
                  <th className="px-4 py-2.5 font-semibold">Actor</th>
                  <th className="px-4 py-2.5 font-semibold">Reason</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Allow Δ</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Res Δ</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Used Δ</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Avail</th>
                  <th className="px-4 py-2.5 font-semibold">When</th>
                </tr>
              </thead>
              <tbody>
                {ledger.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-muted">
                      No ledger events recorded yet.
                    </td>
                  </tr>
                ) : (
                  ledger.map((l) => (
                    <tr key={l.id} className="border-t border-line">
                      <td className="px-4 py-2.5 text-xs">{l.userEmail || l.userId}</td>
                      <td className="px-4 py-2.5 text-xs font-semibold">{l.eventType}</td>
                      <td className="px-4 py-2.5 text-xs text-muted">{l.actorEmail || l.actorUserId || "system"}</td>
                      <td className="px-4 py-2.5 text-xs">{l.reason}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{l.deltaAllowance || "—"}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{l.deltaReserved || "—"}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{l.deltaUsed || "—"}</td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{l.availableAfter}</td>
                      <td className="px-4 py-2.5 text-xs text-muted">{fmtTime(l.createdAt)}</td>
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

function AdjustQuotaForm({
  user,
  onDone,
  onCancel,
}: {
  user: AdminUserSummary;
  onDone: (message: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<"grant" | "reduce">("grant");
  const [amount, setAmount] = useState("90");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Math.floor(Number(amount));
    if (!Number.isFinite(n) || n <= 0) return setErr("Enter a positive whole number of credits.");
    if (reason.trim().length < 3) return setErr("Enter a short reason (at least 3 characters).");
    const delta = mode === "grant" ? n : -n;
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}/credits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ delta, reason: reason.trim() }),
      });
      const body = (await r.json().catch(() => null)) as { message?: string } | null;
      if (!r.ok) throw new Error(body?.message ?? "Adjustment failed.");
      await onDone(`${mode === "grant" ? "Granted" : "Reduced"} ${n} credits for ${user.email}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not adjust quota.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="mt-3 space-y-2 rounded-xl border border-line bg-canvas p-3 text-xs">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setMode("grant")}
          className={`rounded-lg border px-2.5 py-1 font-semibold ${mode === "grant" ? "border-sage bg-sage-soft text-ink" : "border-line text-muted"}`}
        >
          Grant budget
        </button>
        <button
          type="button"
          onClick={() => setMode("reduce")}
          className={`rounded-lg border px-2.5 py-1 font-semibold ${mode === "reduce" ? "border-sage bg-sage-soft text-ink" : "border-line text-muted"}`}
        >
          Reduce remaining (max {user.credits.available})
        </button>
      </div>
      <div className="grid gap-2 sm:grid-cols-[110px_1fr]">
        <input
          type="number"
          min={1}
          max={mode === "reduce" ? Math.max(1, user.credits.available) : 1000000}
          className="field py-1.5 text-xs"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="Credits"
          aria-label="Credits amount"
        />
        <input
          className="field py-1.5 text-xs"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Reason (recorded in audit ledger)"
          aria-label="Adjustment reason"
        />
      </div>
      {err && <p className="text-red-400">{err}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost px-2.5 py-1 text-xs" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="submit" className="btn-primary px-3 py-1 text-xs" disabled={busy || (mode === "reduce" && user.credits.available === 0)}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Save adjustment
        </button>
      </div>
    </form>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 text-xl font-bold tabular-nums">{value}</div>
    </div>
  );
}

/** The user's plan, and a picker to change it. Adding the plan's credits is a separate tick, on by default. */
function PlanPicker({ user, busy, onSet }: { user: AdminUserSummary; busy: boolean; onSet: (plan: PlanId, addCredits: boolean) => void }) {
  const [plan, setPlan] = useState<PlanId>(user.plan);
  const [addCredits, setAddCredits] = useState(true);
  const p = planOf(plan);
  const changed = plan !== user.plan;
  return (
    <div className="min-w-[150px] space-y-1.5">
      <select className="field py-1 text-xs" aria-label={`Plan for ${user.email}`} value={plan} disabled={busy} onChange={(e) => setPlan(e.target.value as PlanId)}>
        {PLANS.map((x) => (
          <option key={x.id} value={x.id}>{x.name}</option>
        ))}
      </select>
      {changed && (
        <>
          {p.credits > 0 && (
            <label className="flex items-center gap-1.5 text-[11px] text-muted">
              <input type="checkbox" checked={addCredits} onChange={(e) => setAddCredits(e.target.checked)} /> Add {p.credits.toLocaleString("en-MY")} credits
            </label>
          )}
          <button type="button" className="btn-primary px-2.5 py-1 text-xs" disabled={busy} onClick={() => onSet(plan, addCredits)}>
            Set plan
          </button>
        </>
      )}
    </div>
  );
}
