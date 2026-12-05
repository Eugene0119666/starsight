"use client";

/**
 * Local demo store (browser localStorage). SIMULATED until the Supabase backend
 * (M4) is connected — keep these function names when swapping it out:
 *   useDB / getEvent / saveEvent / createEvent / deleteEvent
 *   findBySlug / addFeedback
 */
import { useSyncExternalStore } from "react";
import { defaultLines } from "./budget";
import { makeConcept, styleOf } from "./styles";
import type { Feedback, StyleId, WeddingEvent } from "./types";

const KEY = "setpiece:v1";

interface DB {
  events: WeddingEvent[];
}

const T0 = Date.UTC(2026, 11, 5, 3, 0, 0);

function base(over: Partial<WeddingEvent> & { id: string; style: StyleId }): WeddingEvent {
  const s = styleOf(over.style);
  const e: WeddingEvent = {
    couple: "",
    date: "",
    venueType: "Ballroom",
    venueName: "",
    guests: 200,
    budget: null,
    palette: [...s.palette],
    notes: "",
    referenceImage: null,
    step: 1,
    concept: null,
    layout: { tableShape: "round", focal: s.focal, aisle: true, florals: "light", lighting: "warm", ...s.layout },
    shots: [],
    lines: [],
    share: { slug: "", published: false, showBudget: false },
    feedback: [],
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
  return e;
}

function seed(): DB {
  const aisyah = base({
    id: "aisyah-daniel",
    style: "malay",
    couple: "Aisyah & Daniel",
    date: "2027-03-20",
    venueType: "Dewan",
    venueName: "Dewan Seri Cempaka, Shah Alam",
    guests: 400,
    budget: 45000,
    notes: "Bride wants emerald and gold, family prefers a classic pelamin.",
    step: 4,
    share: { slug: "aisyah-daniel", published: true, showBudget: true },
    updatedAt: T0 - 3600e3,
  });
  aisyah.concept = makeConcept(aisyah);
  aisyah.lines = defaultLines(aisyah).map((l, i) =>
    i === 0 ? { ...l, vendor: "Dewan Seri Cempaka", unitCost: 2800, status: "Confirmed" } : i === 1 ? { ...l, vendor: "Katering Mak Long", unitCost: 48, status: "Quoted" } : l,
  );

  const priya = base({
    id: "priya-arjun",
    style: "garden",
    couple: "Priya & Arjun",
    date: "2027-01-16",
    venueType: "Garden",
    venueName: "Glasshouse garden, Seputeh",
    guests: 150,
    budget: 35000,
    step: 3,
    updatedAt: T0 - 7200e3,
  });
  priya.concept = makeConcept(priya);

  const mei = base({
    id: "meiling-jason",
    style: "chinese",
    couple: "Mei Ling & Jason",
    date: "2027-05-08",
    venueType: "Ballroom",
    venueName: "",
    guests: 300,
    budget: 80000,
    step: 1,
    updatedAt: T0 - 9000e3,
  });

  return { events: [aisyah, priya, mei] };
}

let cache: DB | null = null;
const listeners = new Set<() => void>();

function read(): DB {
  if (cache) return cache;
  if (typeof window === "undefined") return serverSnapshot;
  try {
    const raw = window.localStorage.getItem(KEY);
    cache = raw ? (JSON.parse(raw) as DB) : seed();
  } catch {
    cache = seed();
  }
  return cache!;
}

function write(next: DB) {
  cache = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage full (large images) — keep in memory */
  }
  listeners.forEach((l) => l());
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) {
      cache = null;
      listeners.forEach((l) => l());
    }
  });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const serverSnapshot: DB = seed();

export function useDB(): DB {
  return useSyncExternalStore(subscribe, read, () => serverSnapshot);
}

export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

export const getEvent = (db: DB, id: string) => db.events.find((e) => e.id === id) ?? null;

export function saveEvent(e: WeddingEvent) {
  const db = read();
  write({ events: db.events.map((x) => (x.id === e.id ? { ...e, updatedAt: Date.now() } : x)) });
}

export function createEvent(): WeddingEvent {
  const db = read();
  const e = base({ id: `e-${Math.random().toString(36).slice(2, 8)}`, style: "malay", createdAt: Date.now(), updatedAt: Date.now() });
  write({ events: [e, ...db.events] });
  return e;
}

export function deleteEvent(id: string) {
  write({ events: read().events.filter((e) => e.id !== id) });
}

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/&/g, " ")
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 48) || "wedding"
  );
}

export const slugTaken = (slug: string, exceptId: string) =>
  read().events.some((e) => e.id !== exceptId && e.share.published && e.share.slug === slug);

export const findBySlug = (db: DB, slug: string) => db.events.find((e) => e.share.published && e.share.slug === slug) ?? null;

export function addFeedback(eventId: string, f: Omit<Feedback, "at">) {
  const db = read();
  write({ events: db.events.map((e) => (e.id === eventId ? { ...e, feedback: [...e.feedback, { ...f, at: Date.now() }] } : e)) });
}

export function eventStatus(e: WeddingEvent): string {
  const last = e.feedback.at(-1);
  if (last) return last.decision === "approve" ? "Client approved" : "Changes requested";
  if (e.share.published) return "Sent to client";
  if (e.step >= 4) return "Budgeting";
  if (e.step === 3) return "Layout";
  if (e.concept) return "Concept ready";
  return "Brief";
}

export function resetDemo() {
  write(seed());
}
