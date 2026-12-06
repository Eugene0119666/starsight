import { describe, expect, it } from "vitest";
import { DB_VERSION, GARDEN_EVENT_ID, HALL_EVENT_ID, RETIRED_ITEM_IDS, defaultSpace, normalizeDB, seedDB, seedItems, withoutRetired } from "@/lib/seed";
import { dashboard } from "@/lib/metrics";

describe("normalizeDB", () => {
  it("returns the demo data for missing or broken input", () => {
    expect(normalizeDB(null).events.length).toBe(5);
    expect(normalizeDB({ events: "nope" }).events.length).toBe(5);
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
    expect(db.items).toEqual(seedItems());
  });

  it("keeps current-version data as it is", () => {
    const seed = seedDB();
    const again = normalizeDB(JSON.parse(JSON.stringify(seed)));
    expect(again.events.map((e) => [e.id, e.step, e.placements.length])).toEqual(seed.events.map((e) => [e.id, e.step, e.placements.length]));
    expect(again.items).toEqual(seed.items);
  });

  it("adds the wedding catalogue to saved data without replacing existing entries", () => {
    const starter = seedItems();
    const custom = { ...starter[0], id: "it-my-prop", priceSen: 12300 };
    const saved = { ...seedDB(), version: 5, items: [custom] };
    const upgraded = normalizeDB(saved);
    expect(upgraded.items[0]).toEqual(custom);
    expect(upgraded.items.filter((item) => item.category === "Template")).toHaveLength(0);
    expect(upgraded.items.filter((item) => item.modelUrl?.startsWith("/models/hi3d-"))).toHaveLength(19);
    expect(upgraded.items.every((item) => item.priceSen > 0)).toBe(true);
    expect(normalizeDB(upgraded).items).toEqual(upgraded.items);
  });

  it("drops entries without an id", () => {
    expect(normalizeDB({ version: 2, events: [{ couple: "x" }, null, { id: "ok" }] }).events.map((e) => e.id)).toEqual(["ok"]);
  });
});

describe("v3 upgrade: Hi3D model for the pelamin", () => {
  const v2 = () => {
    const db = JSON.parse(JSON.stringify(seedDB()));
    db.version = 2;
    const pel = db.items.find((i: { id: string }) => i.id === "it-pelamin");
    Object.assign(pel, { widthCm: 360, depthCm: 150, heightCm: 260, colours: ["#1f4d3a", "#d9b26a"], modelUrl: null });
    db.events[0].placements[0].zCm = 1100;
    return db;
  };

  it("adds the model, new size and colours to an unchanged saved pelamin and moves its seeded placement", () => {
    const db = normalizeDB(v2());
    const pel = db.items.find((i) => i.id === "it-pelamin")!;
    const seeded = seedItems().find((i) => i.id === "it-pelamin")!;
    expect(pel).toEqual(seeded);
    expect(db.events[0].placements[0]).toMatchObject({ id: "pl-it-pelamin-0-1100", zCm: 1060 });
    expect(dashboard(db.events, db.items).placementsNotFitting).toBe(0);
  });

  it("keeps a vendor's own size and the planner's own position", () => {
    const raw = v2();
    raw.items.find((i: { id: string }) => i.id === "it-pelamin").depthCm = 180;
    raw.events[0].placements[0].zCm = 900;
    const db = normalizeDB(raw);
    const pel = db.items.find((i) => i.id === "it-pelamin")!;
    expect(pel.modelUrl).toBe("/models/pelamin-set.glb");
    expect(pel.depthCm).toBe(180);
    expect(db.events[0].placements[0].zCm).toBe(900);
  });

  it("never replaces a model the vendor already set", () => {
    const raw = v2();
    raw.items.find((i: { id: string }) => i.id === "it-pelamin").modelUrl = "/models/own.glb";
    expect(normalizeDB(raw).items.find((i) => i.id === "it-pelamin")!.modelUrl).toBe("/models/own.glb");
  });
});

describe("v4 upgrade: the event in the photo-built hall", () => {
  const v3 = () => {
    const db = JSON.parse(JSON.stringify(seedDB()));
    db.version = 3;
    db.events = db.events.filter((e: { id: string }) => e.id !== HALL_EVENT_ID && e.id !== GARDEN_EVENT_ID);
    return db;
  };

  it("adds the hall event once, with its venue kit, and keeps the saved events", () => {
    const db = normalizeDB(v3());
    expect(db.events.map((e) => e.id)).toEqual(["aisyah-daniel", "priya-arjun", "meiling-jason", HALL_EVENT_ID, GARDEN_EVENT_ID]);
    expect(db.events[3].space).toEqual({ kind: "room", widthCm: 850, depthCm: 1650, heightCm: 320, kit: "village-hall" });
    expect(dashboard(db.events, db.items).placementsNotFitting).toBe(0);
    expect(normalizeDB(JSON.parse(JSON.stringify(db))).events.length).toBe(5);
  });

  it("does not bring the hall event back after the planner deleted it", () => {
    const db = normalizeDB(v3());
    const without = { ...db, events: db.events.filter((e) => e.id !== HALL_EVENT_ID) };
    expect(normalizeDB(JSON.parse(JSON.stringify(without))).events.length).toBe(4);
  });

  it("leaves out items the vendor no longer has approved", () => {
    const raw = v3();
    raw.items.find((i: { id: string }) => i.id === "it-stand").status = "rejected";
    const hall = normalizeDB(raw).events.find((e) => e.id === HALL_EVENT_ID)!;
    expect(hall.placements.map((p) => p.itemId)).toEqual(["it-pelamin", "it-lantern"]);
  });
});

describe("v5 upgrade: the event in the photo-built flower garden", () => {
  const v4 = () => {
    const db = JSON.parse(JSON.stringify(seedDB()));
    db.version = 4;
    db.events = db.events.filter((e: { id: string }) => e.id !== GARDEN_EVENT_ID);
    return db;
  };

  it("adds the garden event once, with its venue kit, after the saved events", () => {
    const db = normalizeDB(v4());
    expect(db.events.map((e) => e.id)).toEqual(["aisyah-daniel", "priya-arjun", "meiling-jason", HALL_EVENT_ID, GARDEN_EVENT_ID]);
    expect(db.events[4].space).toEqual({ kind: "room", widthCm: 1200, depthCm: 800, heightCm: 500, kit: "flower-garden" });
    expect(dashboard(db.events, db.items).placementsNotFitting).toBe(0);
    expect(normalizeDB(JSON.parse(JSON.stringify(db))).events.length).toBe(5);
  });

  it("does not bring the garden event back after the planner deleted it", () => {
    const db = normalizeDB(v4());
    const without = { ...db, events: db.events.filter((e) => e.id !== GARDEN_EVENT_ID) };
    expect(normalizeDB(JSON.parse(JSON.stringify(without))).events.length).toBe(4);
  });

  it("leaves out items the vendor no longer has approved", () => {
    const raw = v4();
    raw.items.find((i: { id: string }) => i.id === "it-arch").status = "rejected";
    const garden = normalizeDB(raw).events.find((e) => e.id === GARDEN_EVENT_ID)!;
    expect(garden.placements.map((p) => p.itemId)).toEqual(["it-stand", "it-stand", "it-lantern"]);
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

describe("retired template items", () => {
  const retired = { ...seedItems()[0], id: "it-wedding-template-cake", name: "Template · Peach & Gold Cake Display", category: "Template" };

  it("are not in a new catalogue", () => {
    expect(seedItems().some((i) => RETIRED_ITEM_IDS.has(i.id))).toBe(false);
  });

  it("are hidden from saved data unless an event places them", () => {
    const db = { ...seedDB(), items: [...seedItems(), retired] };
    expect(withoutRetired(db).items.some((i) => i.id === retired.id)).toBe(false);
    const placed = { ...db, events: db.events.map((e, i) => (i === 0 ? { ...e, placements: [...e.placements, { id: "pl-x", itemId: retired.id, qty: 1, xCm: 0, zCm: 0, rotationDeg: 0 as const, tint: null }] } : e)) };
    expect(withoutRetired(placed).items.some((i) => i.id === retired.id)).toBe(true);
  });
});
