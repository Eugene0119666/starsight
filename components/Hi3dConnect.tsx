"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, Link2, Loader2, LogOut, Sparkles } from "lucide-react";
import { Hi3dCallError, hi3d, saveKey, savedKey, type Hi3dStatus } from "@/lib/hi3d/client";

type View = { s: "loading" } | { s: "off"; message: string } | { s: "key"; message?: string } | { s: "ready"; status: Hi3dStatus } | { s: "error"; message: string };

const BACK: Record<string, string> = {
  connected: "Hi3D is connected.",
  cancelled: "Hi3D sign-in was cancelled.",
  failed: "Hi3D sign-in did not finish.",
};

/**
 * Connects this app to the planner's own Hi3D account, so "Make 3D model" on an item page spends their personal
 * credits through Hi3D's official MCP. The sign-in happens on Hi3D's site; the app never sees the password.
 */
export function Hi3dConnect() {
  const [view, setView] = useState<View>({ s: "loading" });
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState("");
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const refresh = useCallback(async () => {
    try {
      setView({ s: "ready", status: await hi3d.status() });
    } catch (e) {
      const err = e instanceof Hi3dCallError ? e : new Hi3dCallError("Could not check Hi3D.", "server");
      if (err.code === "off") setView({ s: "off", message: err.message });
      else if (err.code === "key") setView({ s: "key", message: savedKey() ? "That key was not accepted." : undefined });
      else if (err.code === "not_connected") setView({ s: "ready", status: { connected: false, connectedAt: null, balance: null, maxCredits: 0 } });
      else setView({ s: "error", message: err.message });
    }
  }, []);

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
    <section className="card mt-6 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="flex items-center gap-2 font-semibold">
            <Sparkles className="h-4 w-4 text-forest" /> Hi3D connection
          </h2>
          <p className="mt-0.5 text-sm text-muted">Turn an item photo into a 3D model from the item’s page. It uses your own Hi3D credits, the same as Hi3D in Antigravity, with no API bill.</p>
        </div>

        {view.s === "ready" && view.status.connected && (
          <div className="flex items-center gap-3">
            <span className="pill bg-emerald-500/15 text-emerald-300">Connected{view.status.balance !== null ? ` · ${view.status.balance} credits left` : ""}</span>
            <button type="button" className="btn-ghost px-3 py-1.5 text-xs" disabled={busy} onClick={() => void act(async () => (await hi3d.disconnect(), await refresh()))}>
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

      {view.s === "loading" && <p className="mt-3 text-sm text-muted">Checking…</p>}
      {view.s === "off" && <p className="mt-3 text-sm text-muted">{view.message}</p>}
      {view.s === "error" && <p className="mt-3 text-sm text-red-400">{view.message}</p>}
      {view.s === "key" && (
        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            saveKey(key);
            setKey("");
            void refresh();
          }}
        >
          <KeyRound className="h-4 w-4 text-muted" />
          <input type="password" autoComplete="off" aria-label="Admin key" className="field max-w-xs py-1.5" placeholder="Admin key (HI3D_ADMIN_KEY)" value={key} onChange={(e) => setKey(e.target.value)} />
          <button type="submit" className="btn-ghost px-3 py-1.5 text-xs" disabled={!key.trim()}>
            Use this key
          </button>
          <span className="w-full text-xs text-muted">{view.message ?? "Only people with the server’s admin key can spend Hi3D credits. This browser keeps the key."}</span>
        </form>
      )}
      {view.s === "ready" && view.status.connected && (
        <p className="mt-3 text-xs text-muted">Each model is checked against a {view.status.maxCredits}-credit limit before anything is spent, and you confirm every price first.</p>
      )}
      {note && <p className={`mt-3 text-sm ${note.bad ? "text-red-400" : "text-emerald-300"}`}>{note.text}</p>}
    </section>
  );
}
