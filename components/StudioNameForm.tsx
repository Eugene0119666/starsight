"use client";

import Link from "next/link";
import { useState } from "react";

export function StudioNameForm({ initial, next, max, editing }: { initial: string; next: string; max: number; editing: boolean }) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setErr("Enter your studio name.");
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studioName: name }),
      });
      if (!r.ok) {
        const data = (await r.json().catch(() => null)) as { message?: string } | null;
        setErr(data?.message ?? "Could not save. Try again.");
        setBusy(false);
        return;
      }
      // Full navigation so the workspace layout reads the new name on the server.
      window.location.assign(next);
    } catch {
      setErr("Could not save. Check your connection and try again.");
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="mt-6">
      <label className="label" htmlFor="studio-name">
        Studio or business name
      </label>
      <input
        id="studio-name"
        className="field"
        value={name}
        maxLength={max}
        autoFocus
        autoComplete="organization"
        placeholder="e.g. Teratai Weddings"
        onChange={(e) => setName(e.target.value)}
      />
      {err && (
        <p role="alert" className="mt-2 text-sm text-red-300">
          {err}
        </p>
      )}
      <button type="submit" disabled={busy} className="btn-primary mt-5 w-full justify-center py-3 text-sm">
        {busy ? "Saving…" : editing ? "Save" : "Continue"}
      </button>
      {editing && (
        <Link href={next} className="mt-3 block text-center text-xs text-muted hover:underline">
          Cancel
        </Link>
      )}
    </form>
  );
}
