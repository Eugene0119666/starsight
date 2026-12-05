import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import {
  LIBRARY_MAX_BYTES_DEFAULT,
  eventFromTemplate,
  libraryFilePath,
  libraryMaxBytes,
  makeTemplate,
  planSync,
  readAssetMeta,
  readTemplate,
  summaryOf,
  type Template,
} from "@/lib/library";
import { SESSION_COOKIE_NAME, createSession } from "@/lib/auth/session";
import { upsertGoogleUser } from "@/lib/auth/users";
import { seedDB } from "@/lib/seed";
import { resetLibraryLocalForTests } from "@/lib/server/library-store";
import { resetLocalStateForTests } from "@/lib/server/local-state";
import { GET as listRoute } from "@/app/api/library/route";
import { DELETE as deleteTemplateRoute, GET as getTemplateRoute, PUT as putTemplateRoute } from "@/app/api/library/templates/[id]/route";

const req = (path: string, cookieValue: string | null, init: { method?: string; body?: BodyInit; type?: string } = {}) => {
  const headers = new Headers();
  if (cookieValue) headers.set("cookie", `${SESSION_COOKIE_NAME}=${cookieValue}`);
  if (init.type) headers.set("Content-Type", init.type);
  return new NextRequest(`http://localhost${path}`, {
    method: init.method ?? "GET",
    body: init.body,
    headers,
  });
};
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const db = seedDB();
const event = db.events.find((e) => e.placements.length >= 2)!;

describe("library rules", () => {
  it("checks an asset record from the browser", () => {
    const id = "a-0123456789abcdef";
    const ok = readAssetMeta({ id, kind: "model", name: "  Floral   arch ", mime: "whatever", bytes: 2048, thumb: "data:image/png;base64,AAAA", createdAt: 5 }, id);
    expect(ok).toEqual({ id, kind: "model", name: "Floral arch", mime: "model/gltf-binary", bytes: 2048, thumb: "data:image/png;base64,AAAA", createdAt: 5 });
    expect(readAssetMeta({ id, kind: "photo", name: "Wall", mime: "image/jpeg", bytes: 10, thumb: "x".repeat(10) }, id)).toMatchObject({ thumb: null });
    expect(readAssetMeta({ id: "a-ffffffffffffffff", kind: "model", name: "x", bytes: 1 }, id)).toEqual({ error: "bad_id" });
    expect(readAssetMeta({ id, kind: "video", name: "x", bytes: 1 }, id)).toEqual({ error: "bad_kind" });
    expect(readAssetMeta({ id, kind: "photo", name: "x", mime: "image/gif", bytes: 1 }, id)).toEqual({ error: "bad_type" });
    expect(readAssetMeta({ id, kind: "model", name: "x", bytes: 60 * 1024 * 1024 }, id)).toEqual({ error: "too_large" });
    expect(readAssetMeta({ id, kind: "model", name: "", bytes: 1 }, id)).toEqual({ error: "bad_name" });
  });

  it("keeps an event's layout in a template and leaves the client out", () => {
    const t = makeTemplate({ ...event, notes: "secret", budget: 50000, referenceImage: "data:image/png;base64,AAA" }, db.items, "t-abc123", " Hall  layout ", 10);
    expect(t.name).toBe("Hall layout");
    expect(t.event.space).toEqual(event.space);
    expect(t.event.placements).toEqual(event.placements);
    const kept = JSON.stringify(t.event);
    for (const gone of ["couple", "date", "budget", "notes", "referenceImage", "share", "feedback", "shots"]) expect(kept).not.toContain(`"${gone}"`);
    expect(new Set(t.items.map((i) => i.id))).toEqual(new Set(event.placements.map((p) => p.itemId)));
  });

  it("starts a new event from a template with new placement ids and the items this browser lacks", () => {
    const t = makeTemplate(event, db.items, "t-abc123", "Hall", 10);
    const base = { ...db.events[0], id: "e-new", couple: "", date: "", budget: null, feedback: [], share: { slug: "x", published: true, showBudget: true, publishedAt: 1 } };
    const some = db.items.filter((i) => i.id !== t.items[0].id);
    let n = 0;
    const { event: made, missingItems } = eventFromTemplate(t, base, some, (p) => `${p}-${++n}`);
    expect(made.id).toBe("e-new");
    expect(made.couple).toBe("");
    expect(made.share).toEqual({ slug: "", published: false, showBudget: true, publishedAt: null });
    expect(made.space).toEqual(event.space);
    expect(made.placements.map((p) => p.id)).toEqual(event.placements.map((_, i) => `pl-${i + 1}`));
    expect(made.placements.map((p) => p.itemId)).toEqual(event.placements.map((p) => p.itemId));
    expect(missingItems.map((i) => i.id)).toEqual([t.items[0].id]);
    // a placement whose item is nowhere is dropped
    const broken: Template = { ...t, items: [], event: { ...t.event, placements: [{ ...t.event.placements[0], itemId: "it-gone" }] } };
    expect(eventFromTemplate(broken, base, [], (p) => p).event.placements).toEqual([]);
  });

  it("checks a template from the browser", () => {
    const t = makeTemplate(event, db.items, "t-abc123", "Hall", 10);
    expect(readTemplate(t, "t-abc123", 99)).toMatchObject({ id: "t-abc123", name: "Hall", createdAt: 10, updatedAt: 99 });
    expect(readTemplate(t, "../x", 99)).toEqual({ error: "bad_id" });
    expect(readTemplate({ ...t, event: { ...t.event, space: null } }, "t-abc123", 99)).toEqual({ error: "bad_event" });
    expect(readTemplate({ ...t, items: [null] }, "t-abc123", 99)).toEqual({ error: "bad_items" });
    expect(summaryOf(t)).toMatchObject({ id: "t-abc123", placements: event.placements.length, items: t.items.length });
  });

  it("plans a sync: fetch new records, upload new files, drop files deleted elsewhere", () => {
    const plan = planSync(
      [
        { id: "a-1", synced: true },
        { id: "a-2", synced: true },
        { id: "a-3" },
      ],
      [{ id: "a-1" }, { id: "a-4" }],
    );
    expect(plan).toEqual({ add: ["a-4"], upload: ["a-3"], removed: ["a-2"] });
  });

  it("sizes the library and names its files", () => {
    expect(libraryMaxBytes(undefined)).toBe(LIBRARY_MAX_BYTES_DEFAULT);
    expect(libraryMaxBytes("200")).toBe(200 * 1024 * 1024);
    expect(libraryMaxBytes("-1")).toBe(LIBRARY_MAX_BYTES_DEFAULT);
    expect(libraryFilePath("f", "a-1", "model", "model/gltf-binary")).toBe("library/f/a-1.glb");
    expect(libraryFilePath("f", "a-1", "photo", "image/webp")).toBe("library/f/a-1.webp");
    expect(libraryFilePath("f", "a-1", "photo", "image/jpeg")).toBe("library/f/a-1.jpg");
  });
});

describe("authenticated owner-scoped template routes", () => {
  beforeEach(async () => {
    await resetLocalStateForTests();
    await resetLibraryLocalForTests();
  });

  it("refuses unauthenticated callers (never accepts shared studio keys)", async () => {
    const r = await listRoute(req("/api/library", null));
    expect(r.status).toBe(401);
  });

  it("saves, lists, fetches, deletes, and isolates templates strictly per signed-in user", async () => {
    const { user: alice } = await upsertGoogleUser({ sub: "g-alice-tpl", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const { user: bob } = await upsertGoogleUser({ sub: "g-bob-tpl", email: "bob@example.com", emailVerified: true, name: "Bob" });
    const aliceSess = await createSession(alice.id);
    const bobSess = await createSession(bob.id);

    const t = makeTemplate(event, db.items, "t-route1", "Dewan layout", 10);
    expect((await putTemplateRoute(req("/api/library/templates/t-route1", aliceSess.cookieValue, { method: "PUT", body: JSON.stringify(t), type: "application/json" }), ctx("t-route1"))).status).toBe(200);

    const aliceList = await (await listRoute(req("/api/library", aliceSess.cookieValue))).json();
    expect(aliceList.templates).toEqual([expect.objectContaining({ id: "t-route1", name: "Dewan layout", placements: event.placements.length })]);

    // Bob cannot see, read, or delete Alice's template
    const bobList = await (await listRoute(req("/api/library", bobSess.cookieValue))).json();
    expect(bobList.templates).toEqual([]);
    expect((await getTemplateRoute(req("/api/library/templates/t-route1", bobSess.cookieValue), ctx("t-route1"))).status).toBe(404);
    await deleteTemplateRoute(req("/api/library/templates/t-route1", bobSess.cookieValue, { method: "DELETE" }), ctx("t-route1"));

    // Alice's template is untouched and readable
    const back = await (await getTemplateRoute(req("/api/library/templates/t-route1", aliceSess.cookieValue), ctx("t-route1"))).json();
    expect(back.event.placements).toEqual(event.placements);
    expect(back.createdAt).toBe(10);

    // Alice deletes her own template
    expect((await deleteTemplateRoute(req("/api/library/templates/t-route1", aliceSess.cookieValue, { method: "DELETE" }), ctx("t-route1"))).status).toBe(200);
    expect((await getTemplateRoute(req("/api/library/templates/t-route1", aliceSess.cookieValue), ctx("t-route1"))).status).toBe(404);
  });

  it("refuses a template that is not readable", async () => {
    const { user: alice } = await upsertGoogleUser({ sub: "g-alice-tpl-bad", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const aliceSess = await createSession(alice.id);

    const r = await putTemplateRoute(req("/api/library/templates/t-route2", aliceSess.cookieValue, { method: "PUT", body: "{not json", type: "application/json" }), ctx("t-route2"));
    expect(r.status).toBe(400);
    const r2 = await putTemplateRoute(req("/api/library/templates/t-route2", aliceSess.cookieValue, { method: "PUT", body: JSON.stringify({ name: "x", event: {}, items: [] }), type: "application/json" }), ctx("t-route2"));
    expect((await r2.json()).error).toBe("bad_event");
  });
});
