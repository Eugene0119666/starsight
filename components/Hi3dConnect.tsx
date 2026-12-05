"use client";

import { useCallback, useEffect, useState } from "react";
import { Link2, Loader2, LogOut, ShieldCheck, Sparkles, TriangleAlert } from "lucide-react";
import { Hi3dCallError, hi3d, type Hi3dAdminStatus } from "@/lib/hi3d/client";

type View = { s: "loading" } | { s: "ready"; status: Hi3dAdminStatus } | { s: "error"; message: string };

const BACK: Record<string, string> = {
  connected: "Hi3D MCP account is connected.",
  cancelled: "Hi3D sign-in was cancelled.",
  failed: "Hi3D sign-in did not finish.",
};

const ENCRYPTION_LABEL: Record<string, string> = {
  hi3d_secret: "AES-256-GCM via HI3D_SECRET",
  session_secret: "AES-256-GCM via SESSION_SECRET",
  legacy_admin_key: "AES-256-GCM via legacy HI3D_ADMIN_KEY fallback (set HI3D_SECRET to migrate)",
  dev_fallback: "AES-256-GCM via local development key",
  unconfigured: "Encryption secret missing (set HI3D_SECRET or SESSION_SECRET)",
};

/**
 * Admin-only Hi3D MCP OAuth panel.
 * Only active admins can connect/disconnect the provider MCP account or view the provider account balance.
 * OAuth state is bound server-side to the initiating admin and consumed once; tokens remain encrypted server-side.
 */
export function Hi3dConnect({ onStatusChange }: { onStatusChange?: () => void }) {
  const [view, setView] = useState<View>({ s: "loading" });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const status = await hi3d.adminStatus();
      setView({ s: "ready", status });
      onStatusChange?.();
    } catch (e) {
      const err = e instanceof Hi3dCallError ? e : new Hi3dCallError("Could not check Hi3D.", "server");
      if (err.code === "not_connected") {
        setView({
          s: "ready",
          status: {
            connected: false,
            connectedAt: null,
            connectedBy: null,
            balance: null,
            maxCredits: 60,
            encryptionMode: "hi3d_secret",
            needsReconnect: false,
            privateStorage: "local",
          },
        });
      } else {
        setView({ s: "error", message: err.message });
      }
    }
  }, [onStatusChange]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const back = q.get("hi3d");
    if (back) {
      setNote({ text: [BACK[back] ?? "", q.get("why") ?? ""].filter(Boolean).join(" "), bad: back !== "connected" });
      window.history.replaceState(null, "", window.location.pathname);
    }
    void refresh();
  }, [refresh]);

  const act = async (f: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await f();
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : "Something went wrong.", bad: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <Sparkles className="h-4 w-4 text-forest" /> Admin Hi3D MCP Connection
          </h2>
          <p className="mt-1 text-sm text-muted">
            Connect or disconnect the demo Hi3D MCP account. OAuth state is bound to your admin session and consumed once; provider tokens stay encrypted server-side and are never sent to browsers.
          </p>
        </div>

        {view.s === "ready" && view.status.connected && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="pill bg-emerald-500/15 text-emerald-300">
              Connected{view.status.balance !== null ? ` · Provider balance: ${view.status.balance} credits` : ""}
            </span>
            <button
              type="button"
              className="btn-ghost px-3 py-1.5 text-xs"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await hi3d.disconnect();
                  await refresh();
                })
              }
            >
              <LogOut className="h-3.5 w-3.5" /> Disconnect
            </button>
          </div>
        )}

        {view.s === "ready" && !view.status.connected && (
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                window.location.href = (await hi3d.connect()).url;
              })
            }
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />} Connect Hi3D
          </button>
        )}
      </div>

      {view.s === "loading" && <p className="mt-4 text-sm text-muted">Checking Hi3D connection…</p>}
      {view.s === "error" && <p className="mt-4 text-sm text-red-400">{view.message}</p>}

      {view.s === "ready" && (
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-line bg-canvas p-3.5">
            <div className="text-xs text-muted">Provider balance (admin only)</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">
              {view.status.connected && view.status.balance !== null ? view.status.balance : "—"}
            </div>
          </div>
          <div className="rounded-xl border border-line bg-canvas p-3.5">
            <div className="text-xs text-muted">Per-job credit cap</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{view.status.maxCredits}</div>
          </div>
          <div className="rounded-xl border border-line bg-canvas p-3.5">
            <div className="text-xs text-muted">Token encryption</div>
            <div className="mt-1 text-xs font-semibold text-ink">{ENCRYPTION_LABEL[view.status.encryptionMode] ?? view.status.encryptionMode}</div>
          </div>
          <div className="rounded-xl border border-line bg-canvas p-3.5">
            <div className="text-xs text-muted">Private asset storage</div>
            <div className="mt-1 text-xs font-semibold text-ink">
              {view.status.privateStorage === "private_blob"
                ? "Vercel Private Blob (private access)"
                : view.status.privateStorage === "postgres"
                  ? "Neon Postgres private blobs"
                  : "Local private .data folder"}
            </div>
          </div>
        </div>
      )}

      {view.s === "ready" && view.status.needsReconnect && (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <span>
            Previously encrypted Hi3D connection data could not be decrypted with the current server secret. Restore the original <code className="font-mono">HI3D_SECRET</code> (or legacy{" "}
            <code className="font-mono">HI3D_ADMIN_KEY</code> for one-time migration) or click <strong>Connect Hi3D</strong> to re-authenticate.
          </span>
        </div>
      )}

      {view.s === "ready" && view.status.connected && view.status.connectedAt && (
        <p className="mt-3 text-xs text-muted">
          Connected on {new Date(view.status.connectedAt).toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" })}. Planners never see this provider account balance; they only see their own internal ProtoDrop quota.
        </p>
      )}

      <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-line bg-canvas px-4 py-3 text-xs leading-relaxed text-muted">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-forest" />
        <span>
          <strong>Demo vs public production:</strong> This demo may use the admin-configured Hi3D MCP account with internal ProtoDrop quotas (no sales, payments, or rollover). Because Hi3D personal credits are non-transferable, any public paid multi-tenant launch requires a separately authorized Hi3D commercial API or agreement.
        </span>
      </div>

      {note && <p className={`mt-3 text-sm ${note.bad ? "text-red-400" : "text-emerald-300"}`}>{note.text}</p>}
    </section>
  );
}
