"use client";

import { TopBar } from "@/components/TopBar";
import { EventCard, NewEventButton, NewEventCard } from "@/components/EventCards";
import { TemplateList } from "@/components/Templates";
import { useDB } from "@/lib/store";

export default function EventsPage() {
  const db = useDB();
  const sorted = [...db.events].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
  return (
    <>
      <TopBar crumbs={[{ label: "Workspace", href: "/" }, { label: "Events" }]} />
      <main className="mx-auto max-w-6xl px-6 py-8 lg:px-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Events</h1>
            <p className="mt-1 text-muted">Create a venue from photos or reopen an event to finish the layout and quote.</p>
          </div>
          <NewEventButton />
        </div>
        <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {sorted.map((e) => (
            <EventCard key={e.id} e={e} />
          ))}
          <NewEventCard />
        </div>
        <TemplateList />
      </main>
    </>
  );
}
