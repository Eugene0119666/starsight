"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BookmarkPlus, LayoutTemplate, Loader2, Trash2, X } from "lucide-react";
import { useAssets } from "@/lib/asset-store";
import { NAME_MAX } from "@/lib/assets";
import type { TemplateSummary } from "@/lib/library";
import { deleteTemplate, saveAsTemplate, startFromTemplate } from "@/lib/templates-client";
import type { Item, WeddingEvent } from "@/lib/types";

/**
 * Event templates, kept in the studio library on the app server: save an event's space, layout, colours and budget
 * lines with its items, and start the next client's event from it on any laptop.
 */

const whyOff = (state: string, message: string | null) =>
  state === "key"
    ? "Type the studio key on the Assets page to save templates."
    : state === "off"
      ? "Templates need the studio library, which is off on this server."
      : state === "syncing" || state === "idle"
        ? null
        : (message ?? "The studio library did not answer.");

/** "Save as template" on the event page. */
export function SaveTemplateButton({ ev, items }: { ev: WeddingEvent; items: Item[] }) {
  const lib = useAssets();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const ready = lib.cloud.state === "synced";
  const suggested = `${ev.venueName || ev.venueType} layout`.slice(0, NAME_MAX);

  return (
    <div className="relative">
      <button
        type="button"
        className="btn-ghost py-2"
        title="Keep this event's space, layout, colours and budget lines to start other events from, on any laptop"
        onClick={() => {
          setOpen((o) => !o);
          setName(suggested);
          setNote(null);
        }}
      >
        <BookmarkPlus className="h-4 w-4" /> Save as template
      </button>
      {open && (
        <div className="card absolute right-0 z-20 mt-2 w-80 p-3 text-sm shadow-lg">
          <div className="flex items-start justify-between gap-2">
            <div className="font-semibold">Save as template</div>
            <button type="button" className="rounded p-0.5 text-muted hover:text-ink" aria-label="Close" onClick={() => setOpen(false)}>
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-1 text-xs text-muted">Keeps the space, layout, colours, budget lines and the {new Set(ev.placements.map((p) => p.itemId)).size} items placed. Leaves out the couple, date, budget, notes and link.</p>
          {ready ? (
            <form
              className="mt-2 space-y-2"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setNote(null);
                try {
                  await saveAsTemplate(ev, items, name);
                  setNote({ ok: true, text: `Saved “${name.trim()}”. Start an event from it on the Events page.` });
                } catch (err) {
                  setNote({ ok: false, text: err instanceof Error ? err.message : "The template could not be saved." });
                } finally {
                  setBusy(false);
                }
              }}
            >
              <input aria-label="Template name" className="field py-1.5!" maxLength={NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
              <button type="submit" className="btn-primary w-full py-2" disabled={busy || !name.trim()}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save template
              </button>
            </form>
          ) : (
            <p className="mt-2 text-xs text-amber-300">
              {whyOff(lib.cloud.state, lib.cloud.message) ?? "Checking the studio library…"}{" "}
              {lib.cloud.state === "key" && (
                <Link href="/assets" className="font-semibold underline">
                  Assets
                </Link>
              )}
            </p>
          )}
          {note && <p className={`mt-2 text-xs ${note.ok ? "text-emerald-300" : "text-red-400"}`}>{note.text}</p>}
        </div>
      )}
    </div>
  );
}

/** The templates on the Events page, each with "Start an event". */
export function TemplateList() {
  const lib = useAssets();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = lib.cloud.templates;
  const off = lib.cloud.state === "synced" ? null : whyOff(lib.cloud.state, lib.cloud.message);

  const start = async (t: TemplateSummary) => {
    setBusy(t.id);
    setError(null);
    try {
      const ev = await startFromTemplate(t.id);
      router.push(`/events/${ev.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The event could not be started.");
      setBusy(null);
    }
  };

  return (
    <section className="mt-10">
      <div className="flex items-center gap-2">
        <LayoutTemplate className="h-5 w-5 text-muted" />
        <h2 className="text-xl font-bold tracking-tight">Templates</h2>
      </div>
      <p className="mt-1 text-sm text-muted">Start the next client from a saved layout: the space, items, colours and budget lines come with it. Save one with “Save as template” on any event.</p>
      {off && <p className="mt-3 text-sm text-amber-300">{off}</p>}
      {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
      {lib.cloud.state === "synced" && list.length === 0 && <p className="mt-3 text-sm text-muted">No templates yet.</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((t) => (
          <div key={t.id} className="card flex flex-col gap-2 p-4">
            <div className="font-semibold">{t.name}</div>
            <div className="text-xs text-muted">
              {t.venueName || t.venueType} · {t.space.kind === "table" ? `${t.space.widthCm} cm table` : `${t.space.widthCm} × ${t.space.depthCm} cm`} · {t.items} item{t.items === 1 ? "" : "s"}, {t.placements} placed
            </div>
            <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <button type="button" className="btn-ghost shrink-0 whitespace-nowrap px-3! py-1.5! text-xs!" disabled={busy !== null} onClick={() => void start(t)}>
                {busy === t.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LayoutTemplate className="h-3.5 w-3.5" />} Start an event
              </button>
              {confirm === t.id ? (
                <span className="ml-auto flex items-center gap-2 whitespace-nowrap text-xs">
                  <span className="text-red-300">Delete for everyone?</span>
                  <button
                    type="button"
                    className="font-semibold text-red-300 hover:underline"
                    onClick={() => {
                      setConfirm(null);
                      void deleteTemplate(t.id).catch((e: unknown) => setError(e instanceof Error ? e.message : "Not deleted."));
                    }}
                  >
                    Delete
                  </button>
                  <button type="button" className="text-muted hover:underline" onClick={() => setConfirm(null)}>
                    Cancel
                  </button>
                </span>
              ) : (
                <button type="button" className="ml-auto rounded-lg p-1.5 text-muted hover:text-red-400" aria-label={`Delete template ${t.name}`} onClick={() => setConfirm(t.id)}>
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
