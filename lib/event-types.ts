import type { EventType } from "./types";

export const EVENT_TYPES: { id: EventType; label: string }[] = [
  { id: "wedding", label: "Wedding" },
  { id: "engagement", label: "Engagement" },
  { id: "birthday", label: "Birthday" },
  { id: "corporate", label: "Corporate or launch" },
  { id: "other", label: "Other" },
];

export const eventTypeOf = (id: EventType | undefined) => EVENT_TYPES.find((t) => t.id === id) ?? EVENT_TYPES[0];
