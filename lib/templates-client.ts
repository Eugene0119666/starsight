"use client";

import { currentTemplates, setTemplates } from "./asset-store";
import { eventFromTemplate, makeTemplate, summaryOf, templateBytes, TEMPLATE_MAX_BYTES } from "./library";
import { library } from "./library-client";
import { newId } from "./seed";
import { addEvent } from "./store";
import type { Item, WeddingEvent } from "./types";

/** Event templates in the studio library: save an event as one, start a new event from one, delete one. */

const templateId = () => `t-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export async function saveAsTemplate(event: WeddingEvent, items: Item[], name: string): Promise<void> {
  const t = makeTemplate(event, items, templateId(), name, Date.now());
  if (templateBytes(t) > TEMPLATE_MAX_BYTES) throw new Error("This event is too large to save as a template: its item photos are too big. Use smaller photos.");
  await library.saveTemplate(t);
  setTemplates([summaryOf(t), ...currentTemplates()]);
}

/** A new event from the template, with any of its items this browser lacks. Returns the new event. */
export async function startFromTemplate(id: string): Promise<WeddingEvent> {
  const t = await library.template(id);
  return addEvent((base, items) => eventFromTemplate(t, base, items, newId));
}

export async function deleteTemplate(id: string): Promise<void> {
  await library.removeTemplate(id);
  setTemplates(currentTemplates().filter((t) => t.id !== id));
}
