import { checkFit } from "./fit";
import type { Item, WeddingEvent } from "./types";

export interface Dashboard {
  linksSent: number;
  approved: number;
  changesRequested: number;
  itemsApproved: number;
  itemsInReview: number;
  itemsRejected: number;
  itemsNeedModel: number;
  placementsNotFitting: number;
  /** Median minutes from creating an event to sending its link, over events that have been sent. null when none. */
  medianMinutesToLink: number | null;
}

export function lastDecision(e: Pick<WeddingEvent, "feedback">) {
  return e.feedback.at(-1)?.decision ?? null;
}

export function dashboard(events: WeddingEvent[], items: Item[]): Dashboard {
  const byId = new Map(items.map((i) => [i.id, i]));
  const sent = events.filter((e) => e.share.published);
  const minutes = sent
    .filter((e) => e.share.publishedAt !== null && e.share.publishedAt >= e.createdAt)
    .map((e) => (e.share.publishedAt! - e.createdAt) / 60000)
    .sort((a, b) => a - b);
  const mid = minutes.length ? (minutes.length % 2 ? minutes[(minutes.length - 1) / 2] : (minutes[minutes.length / 2 - 1] + minutes[minutes.length / 2]) / 2) : null;

  let notFitting = 0;
  for (const e of events) {
    for (const p of e.placements) {
      const it = byId.get(p.itemId);
      if (it && !checkFit(it, e.space, p).fits) notFitting++;
    }
  }

  return {
    linksSent: sent.length,
    approved: events.filter((e) => lastDecision(e) === "approve").length,
    changesRequested: events.filter((e) => lastDecision(e) === "changes").length,
    itemsApproved: items.filter((i) => i.status === "approved").length,
    itemsInReview: items.filter((i) => i.status === "review").length,
    itemsRejected: items.filter((i) => i.status === "rejected").length,
    itemsNeedModel: items.filter((i) => i.status === "needs-model").length,
    placementsNotFitting: notFitting,
    medianMinutesToLink: mid === null ? null : Math.round(mid),
  };
}
