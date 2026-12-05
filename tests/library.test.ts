import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";
import { assetIdFromHash } from "@/lib/assets";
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
import { seedDB } from "@/lib/seed";
import { ownerFolder, ownerOf } from "@/lib/server/owner";
import { GET as listRoute } from "@/app/api/library/route";
import { DELETE as deleteAssetRoute, PATCH as renameRoute, PUT as putAssetRoute } from "@/app/api/library/assets/[id]/route";
import { GET as getFileRoute, PUT as putFileRoute } from "@/app/api/library/assets/[id]/file/route";
import { DELETE as deleteTemplateRoute, GET as getTemplateRoute, PUT as putTemplateRoute } from "@/app/api/library/templates/[id]/route";

const KEY = "test-studio-key-0123456789";
const glb = (fill: number) => {
  const b = new Uint8Array(64).fill(fill);
  b.set([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 64, 0, 0, 0]);
  return b;
};
const idOf = (b: Uint8Array) => assetIdFromHash(createHash("sha256").update(b).digest("hex"));
const req = (path: string, init: { method?: string; body?: BodyInit; key?: string | null; type?: string } = {}) =>
  new NextRequest(`http://localhost${path}`, {
    method: init.method ?? "GET",
    body: init.body,
    headers: { ...(init.key === null ? {} : { "x-studio-key": init.key ?? KEY }), ...(init.type ? { "Content-Type": init.type } : {}) },
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const db = seedDB();
const event = db.events.find((e) => e.placements.length >= 2)!;

beforeAll(() => {
  process.env.STUDIO_KEY = KEY;
});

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

describe("library owner", () => {
  it("needs the studio key, and hides the folder behind it", () => {
    expect(ownerOf(req("/api/library"))).toBe("studio");
    expect(ownerOf(req("/api/library", { key: "wrong-key-0123456789" }))).toBeNull();
    expect(ownerOf(req("/api/library", { key: null }))).toBeNull();
    const folder = ownerFolder("studio");
    process.env.STUDIO_KEY = `${KEY}-other`;
    expect(ownerFolder("studio")).not.toBe(folder);
    process.env.STUDIO_KEY = KEY;
  });
});

describe("library routes on a laptop server", () => {
  const model = glb(7);
  const id = idOf(model);
  const meta = { id, kind: "model", name: "Arch", mime: "model/gltf-binary", bytes: model.length, thumb: null, createdAt: 1 };

  it("refuses a browser without the key", async () => {
    const r = await listRoute(req("/api/library", { key: null }));
    expect(r.status).toBe(403);
    expect((await r.json()).error).toBe("key");
  });

  it("saves a model, lists it, serves it, renames and deletes it", async () => {
    // the record waits for its file
    expect((await putAssetRoute(req(`/api/library/assets/${id}`, { method: "PUT", body: JSON.stringify({ asset: meta }), type: "application/json" }), ctx(id))).status).toBe(409);
    // a file that is not the one the id names is refused
    const other = glb(8);
    expect((await putFileRoute(req(`/api/library/assets/${id}/file?kind=model`, { method: "PUT", body: other }), ctx(id))).status).toBe(400);
    expect((await putFileRoute(req(`/api/library/assets/${id}/file?kind=model`, { method: "PUT", body: model }), ctx(id))).status).toBe(200);
    expect((await putAssetRoute(req(`/api/library/assets/${id}`, { method: "PUT", body: JSON.stringify({ asset: meta }), type: "application/json" }), ctx(id))).status).toBe(200);

    const list = await (await listRoute(req("/api/library"))).json();
    expect(list.mode).toBe("local");
    expect(list.assets).toEqual([{ ...meta, url: null }]);
    expect(list.usedBytes).toBe(model.length);

    const file = await getFileRoute(req(`/api/library/assets/${id}/file`), ctx(id));
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(model);

    expect((await renameRoute(req(`/api/library/assets/${id}`, { method: "PATCH", body: JSON.stringify({ name: "Floral arch" }), type: "application/json" }), ctx(id))).status).toBe(200);
    expect((await (await listRoute(req("/api/library"))).json()).assets[0].name).toBe("Floral arch");

    expect((await deleteAssetRoute(req(`/api/library/assets/${id}`, { method: "DELETE" }), ctx(id))).status).toBe(200);
    expect((await (await listRoute(req("/api/library"))).json()).assets).toEqual([]);
    expect((await getFileRoute(req(`/api/library/assets/${id}/file`), ctx(id))).status).toBe(404);
  });

  it("refuses a file once the library is full", async () => {
    process.env.LIBRARY_MAX_MB = String(32 / 1024 / 1024);
    try {
      await putFileRoute(req(`/api/library/assets/${id}/file?kind=model`, { method: "PUT", body: model }), ctx(id));
      const r = await putAssetRoute(req(`/api/library/assets/${id}`, { method: "PUT", body: JSON.stringify({ asset: meta }), type: "application/json" }), ctx(id));
      expect(r.status).toBe(413);
      expect((await r.json()).error).toBe("full");
    } finally {
      delete process.env.LIBRARY_MAX_MB;
    }
  });

  it("saves, lists, sends and deletes a template", async () => {
    const t = makeTemplate(event, db.items, "t-route1", "Dewan layout", 10);
    expect((await putTemplateRoute(req("/api/library/templates/t-route1", { method: "PUT", body: JSON.stringify(t), type: "application/json" }), ctx("t-route1"))).status).toBe(200);
    const list = await (await listRoute(req("/api/library"))).json();
    expect(list.templates).toEqual([expect.objectContaining({ id: "t-route1", name: "Dewan layout", placements: event.placements.length })]);
    const back = await (await getTemplateRoute(req("/api/library/templates/t-route1"), ctx("t-route1"))).json();
    expect(back.event.placements).toEqual(event.placements);
    expect(back.createdAt).toBe(10);
    expect((await deleteTemplateRoute(req("/api/library/templates/t-route1", { method: "DELETE" }), ctx("t-route1"))).status).toBe(200);
    expect((await getTemplateRoute(req("/api/library/templates/t-route1"), ctx("t-route1"))).status).toBe(404);
  });

  it("refuses a template that is not readable", async () => {
    const r = await putTemplateRoute(req("/api/library/templates/t-route2", { method: "PUT", body: "{not json", type: "application/json" }), ctx("t-route2"));
    expect(r.status).toBe(400);
    const r2 = await putTemplateRoute(req("/api/library/templates/t-route2", { method: "PUT", body: JSON.stringify({ name: "x", event: {}, items: [] }), type: "application/json" }), ctx("t-route2"));
    expect((await r2.json()).error).toBe("bad_event");
  });
});
