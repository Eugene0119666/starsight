"use client";

import { Cloud, CloudOff, Loader2, RefreshCw } from "lucide-react";
import { syncLibrary, useAssets } from "@/lib/asset-store";
import { fmtBytes } from "@/lib/assets";
import { StudioKeyForm, usePrimaryKeyForm } from "./StudioKeyForm";

/**
 * Whether the asset library is also saved on the app server (Neon and Blob), so it follows the planner to any laptop.
 * Shown on the Assets page. The studio key is the one Hi3D uses, so it is typed once, in the Hi3D card when that asks.
 */
export function LibraryStatus() {
  const lib = useAssets();
  const c = lib.cloud;
  const keyAsked = usePrimaryKeyForm();
  const saved = lib.uploads.filter((a) => a.synced).length;

  return (
    <section className="card mt-5 p-4 text-sm" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-semibold">
          {c.state === "synced" ? <Cloud className="h-4 w-4 text-emerald-300" /> : c.state === "syncing" || c.state === "idle" ? <Loader2 className="h-4 w-4 animate-spin text-muted" /> : <CloudOff className="h-4 w-4 text-muted" />}
          Studio library
        </div>
        {(c.state === "synced" || c.state === "error") && (
          <button type="button" className="btn-ghost px-3! py-1.5! text-xs!" onClick={() => void syncLibrary()}>
            <RefreshCw className="h-3.5 w-3.5" /> Check again
          </button>
        )}
      </div>

      {c.state === "synced" && (
        <p className="mt-2 text-muted">
          Saved on the app server, so your assets and templates follow you to any laptop: {saved} of {lib.uploads.length} assets saved, {fmtBytes(c.usedBytes)} of {fmtBytes(c.maxBytes)} used.
          {c.pending > 0 && <span className="ml-1 text-ink">Uploading {c.pending}…</span>}
        </p>
      )}
      {(c.state === "syncing" || c.state === "idle") && <p className="mt-2 text-muted">Checking the studio library…</p>}
      {c.state === "off" && <p className="mt-2 text-muted">Off on this server, so assets stay in this browser. Set STUDIO_KEY or HI3D_ADMIN_KEY on the server to turn it on.</p>}
      {c.state === "storage" && <p className="mt-2 text-muted">{c.message}</p>}
      {c.state === "error" && <p className="mt-2 text-red-400">{c.message ?? "The studio library did not answer."}</p>}
      {c.state === "key" &&
        (keyAsked ? (
          <p className="mt-2 text-muted">Type the studio key in the Hi3D card above. The same key saves your assets and templates to the app server.</p>
        ) : (
          <StudioKeyForm note="Type the studio key once on each laptop to save assets and templates to the app server. This browser keeps it." />
        ))}
      {c.state === "synced" && c.message && <p className="mt-2 text-red-400">{c.message}</p>}
    </section>
  );
}
