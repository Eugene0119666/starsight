"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { KeyRound } from "lucide-react";
import { saveKey } from "@/lib/hi3d/client";

/**
 * The one field where a browser is given the studio key. The Hi3D card shows it (primary); the library card shows its
 * own copy only when the Hi3D card is not asking, so the page never shows two key fields.
 */

let primaryShown = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/** Whether a primary key form is on the page. */
export const usePrimaryKeyForm = () =>
  useSyncExternalStore(
    (cb) => (subs.add(cb), () => void subs.delete(cb)),
    () => primaryShown > 0,
    () => false,
  );

export function StudioKeyForm({ primary = false, note, placeholder = "Studio key" }: { primary?: boolean; note: string; placeholder?: string }) {
  const [key, setKey] = useState("");

  useEffect(() => {
    if (!primary) return;
    primaryShown++;
    emit();
    return () => {
      primaryShown--;
      emit();
    };
  }, [primary]);

  return (
    <form
      className="mt-3 flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        saveKey(key);
        setKey("");
      }}
    >
      <KeyRound className="h-4 w-4 text-muted" />
      <input type="password" autoComplete="off" aria-label="Studio key" className="field max-w-xs py-1.5!" placeholder={placeholder} value={key} onChange={(e) => setKey(e.target.value)} />
      <button type="submit" className="btn-ghost px-3! py-1.5! text-xs!" disabled={!key.trim()}>
        Use this key
      </button>
      <span className="w-full text-xs text-muted">{note}</span>
    </form>
  );
}
