import { describe, expect, it } from "vitest";
import { DB_VERSION, defaultSpace, normalizeDB, seedDB } from "@/lib/seed";
import { dashboard } from "@/lib/metrics";

describe("normalizeDB", () => {
  it("returns the demo data for missing or broken input", () => {
    expect(normalizeDB(null).events.length).toBe(3);
    expect(normalizeDB({ events: "nope" }).events.length).toBe(3);
  });

  it("upgrades data saved by the four-step version without losing events", () => {
    const v1 = {
      events: [
        { id: "a", couple: "A & B", step: 3, style: "garden", venueType: "Garden", share: { slug: "a-b", published: true, showBudget: false }, feedback: [] },
        { id: "c", couple: "C & D", step: 4, style: "malay" },
        { id: "e", couple: "E & F", step: 1 },
      ],
    };
    const db = normalizeDB(v1);
    expect(db.version).toBe(DB_VERSION);
    expect(db.events.map((e) => e.step)).toEqual([4, 5, 1]); // old Layout -> 4, old Budget -> 5
    const a = db.events[0];
    expect(a.couple).toBe("A & B");
    expect(a.placements).toEqual([]);
    expect(a.space).toEqual(defaultSpace("room", "Garden"));
    expect(a.share).toEqual({ slug: "a-b", published: true, showBudget: false, publishedAt: null });
    expect(a.themes.length).toBeGreaterThan(0);
    expect(db.items.length).toBe(6);
  });

  it("keeps current-version data as it is", () => {
    const seed = seedDB();
    const again = normalizeDB(JSON.parse(JSON.stringify(seed)));
    expect(again.events.map((e) => [e.id, e.step, e.placements.length])).toEqual(seed.events.map((e) => [e.id, e.step, e.placements.length]));
    expect(again.items).toEqual(seed.items);
  });

  it("drops entries without an id", () => {
    expect(normalizeDB({ version: 2, events: [{ couple: "x" }, null, { id: "ok" }] }).events.map((e) => e.id)).toEqual(["ok"]);
  });
});

describe("demo data", () => {
  it("places only approved items that fit", () => {
    const db = seedDB();
    const d = dashboard(db.events, db.items);
    expect(d.placementsNotFitting).toBe(0);
    for (const e of db.events) for (const p of e.placements) expect(db.items.find((i) => i.id === p.itemId)?.status).toBe("approved");
  });

  it("reports the studio numbers", () => {
    const db = seedDB();
    const d = dashboard(db.events, db.items);
    expect(d.linksSent).toBe(1);
    expect(d.itemsInReview).toBe(1);
    expect(d.medianMinutesToLink).toBe(78);
  });
});
