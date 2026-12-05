import { describe, expect, it } from "vitest";
import { addShareFeedback, canWrite, deleteShare, getShare, isEventPayload, putShare } from "@/lib/share-server";
import { seedDB } from "@/lib/seed";

const TOKEN = "planner-browser-token-0001";
const OTHER = "someone-else-token-000002";

describe("share store", () => {
  const db = seedDB();
  const ev = { ...db.events.find((e) => e.id === "aisyah-daniel")!, referenceImage: "data:image/png;base64,AAAA" };

  it("lets the first browser publish and blocks other browsers", () => {
    deleteShare("aisyah-daniel");
    expect(canWrite("aisyah-daniel", TOKEN)).toBe(true);
    putShare("aisyah-daniel", ev, db.items, TOKEN);
    expect(canWrite("aisyah-daniel", TOKEN)).toBe(true);
    expect(canWrite("aisyah-daniel", OTHER)).toBe(false);
    expect(canWrite("aisyah-daniel", null)).toBe(false);
    expect(canWrite("aisyah-daniel", "short")).toBe(false);
  });

  it("keeps only the items the event uses and drops the private inspiration photo", () => {
    const snap = getShare("aisyah-daniel")!;
    expect(snap.event.referenceImage).toBeNull();
    expect(snap.items.map((i) => i.id).sort()).toEqual(["it-lantern", "it-pelamin", "it-stand"]);
  });

  it("keeps client responses when the planner publishes again", () => {
    addShareFeedback("aisyah-daniel", { name: "Aisyah", decision: "approve", note: "" });
    const again = putShare("aisyah-daniel", { ...ev, feedback: [] }, db.items, TOKEN);
    expect(again.feedback.map((f) => f.name)).toEqual(["Aisyah"]);
    expect(again.event.feedback.length).toBe(1);
  });

  it("returns null for responses to a page that does not exist", () => {
    expect(addShareFeedback("no-such-page", { name: "x", decision: "approve", note: "" })).toBeNull();
  });

  it("frees the link for anyone after it is removed", () => {
    deleteShare("aisyah-daniel");
    expect(getShare("aisyah-daniel")).toBeNull();
    expect(canWrite("aisyah-daniel", OTHER)).toBe(true);
  });

  it("checks the event shape and that the slug matches", () => {
    expect(isEventPayload(ev, "aisyah-daniel")).toBe(true);
    expect(isEventPayload(ev, "other")).toBe(false);
    expect(isEventPayload({ id: "x" }, "x")).toBe(false);
  });
});
