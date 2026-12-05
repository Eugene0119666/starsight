"use client";

import { useEffect } from "react";
import { reportSync, useShareSync } from "@/lib/share-client";
import { useDB, useHydrated } from "@/lib/store";
import type { Item, WeddingEvent } from "@/lib/types";

function SyncOne({ ev, items }: { ev: WeddingEvent; items: Item[] }) {
  const s = useShareSync(ev, items);
  useEffect(() => reportSync(ev.id, s), [ev.id, s]);
  return null;
}

/**
 * Keeps every published event's client page up to date on the app server and pulls client responses,
 * on any workspace page. Renders nothing.
 */
export function ShareSync() {
  const db = useDB();
  const hydrated = useHydrated();
  if (!hydrated) return null;
  return (
    <>
      {db.events.map((e) => (
        <SyncOne key={e.id} ev={e} items={db.items} />
      ))}
    </>
  );
}
