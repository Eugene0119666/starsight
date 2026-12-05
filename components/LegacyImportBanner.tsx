"use client";

import { useEffect, useState } from "react";
import { Download, Loader2, X } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { detectLegacyWorkspace, dismissLegacyWorkspaceImport, importLegacyWorkspace, type LegacyLocalSummary } from "@/lib/store";

/**
 * Offers an explicit, authenticated import when this browser holds pre-OAuth localStorage / IndexedDB data.
 * Never silently overwrites server data or hands another account's published proposals over.
 */
export function LegacyImportBanner() {
  const { user } = useAuth();
  const [legacy, setLegacy] = useState<LegacyLocalSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLegacy(detectLegacyWorkspace(user.id));
  }, [user.id]);

  if (!legacy && !result) return null;

  const runImport = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await importLegacyWorkspace(user.id);
      const parts = [`Imported ${r.importedEvents} event(s), ${r.importedItems} item(s), and ${r.importedAssets} private asset(s).`];
      if (r.claimedSlugs.length) parts.push(`Migrated proposal links: ${r.claimedSlugs.join(", ")}.`);
      if (r.skippedSlugs.length) {
        parts.push(
          `Skipped claiming ${r.skippedSlugs.map((s) => `/e/${s.slug}`).join(", ")} (imported as unpublished drafts so existing ownership is preserved).`,
        );
      }
      setLegacy(null);
      setResult(parts.join(" "));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not import local browser data.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-b border-line bg-sage-tint/70 px-6 py-3 text-xs lg:px-10">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
        {result ? (
          <>
            <span className="text-emerald-300">{result}</span>
            <button type="button" className="text-muted hover:text-ink" onClick={() => setResult(null)} aria-label="Dismiss notice">
              <X className="h-4 w-4" />
            </button>
          </>
        ) : legacy ? (
          <>
            <div className="min-w-0 flex-1 leading-relaxed text-ink/90">
              <span className="font-semibold text-forest">Local browser data detected:</span> {legacy.eventsCount} event(s) and {legacy.itemsCount} item(s) saved in this browser before sign-in.
              Import them into <strong>{user.email}</strong> so they sync across devices.
              {legacy.hasShareToken && " Legacy published links are only migrated if this browser's owner token matches."}
              {error && <span className="ml-2 text-red-300">{error}</span>}
            </div>
            <div className="flex items-center gap-2">
              <button type="button" className="btn-primary px-3 py-1.5 text-xs" disabled={busy} onClick={() => void runImport()}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                {busy ? "Importing…" : "Import into my account"}
              </button>
              <button
                type="button"
                className="btn-ghost px-3 py-1.5 text-xs"
                disabled={busy}
                onClick={() => {
                  dismissLegacyWorkspaceImport(user.id);
                  setLegacy(null);
                }}
              >
                Dismiss
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
