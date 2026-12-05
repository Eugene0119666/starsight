import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FLOWER_GARDEN, VILLAGE_HALL, cleanPieces, gardenLayout, kitOf, kitParts, piecesKit, piecesSpace, type HallKit, type VenuePieces } from "@/lib/venue-kit";
import { checkPieces, piecesSummary, readPiecesPrevious } from "@/lib/vision-pieces";
import { readVisionRequest } from "@/lib/vision-scene";

// The routes need a signed-in planner; this stands in for the session check (tests/auth-roles covers the real one).
const auth = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/lib/auth/guards", () => ({
  noStoreHeaders: { "Cache-Control": "no-store" },
  requireApiAdmin: async () => ({ ok: false, response: Response.json({ error: "forbidden" }, { status: 403 }) }),
  requireApiUser: async () =>
    auth.signedIn
      ? { ok: true, user: { id: "u_test", role: "planner" }, sessionId: "s_test" }
      : { ok: false, response: Response.json({ error: "unauthenticated", message: "Sign in first." }, { status: 401 }) },
}));

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
const sizes = { widthCm: 840, depthCm: 1450, heightCm: 368 };

const hallAnswer = (over: Record<string, unknown> = {}) => ({
  kind: "hall",
  name: "Community hall",
  sizeNote: "The planner's measurements.",
  ...sizes,
  hall: {
    roofRise: 0.4,
    bayCm: 320,
    window: { widthCm: 110, heightCm: 170, sillCm: 95 },
    pieces: {
      courtLines: true,
      stage: true,
      stageDoors: true,
      speakers: true,
      windows: "both",
      stripLights: true,
      stageLights: false,
      noticeBoard: true,
      sideDoor: false,
      heater: false,
      curtain: "#2f6b2a",
      windowCurtain: "#6a4523",
      gable: "#b9773a",
    },
    colours: { floor: "#d9a24e", line: "#f7f4ea", wall: "#bcd4e6", dado: "#e8c46c", skirting: "#f6efdd", timber: "#7a3c12", roof: "#7c3a14" },
  },
  garden: null,
  ...over,
});

describe("cleanPieces", () => {
  it("keeps a sound hall answer as it is", () => {
    const p = cleanPieces(hallAnswer())!;
    expect(p.kind).toBe("hall");
    expect(p.hall!.pieces.windows).toBe("both");
    expect(p.hall!.colours.wall).toBe("#bcd4e6");
    expect(p.widthCm).toBe(840);
  });

  it("clamps numbers, replaces bad colours with the village hall's and turns missing switches off", () => {
    const raw = hallAnswer({ widthCm: 99999, heightCm: -4, hall: { roofRise: 3, bayCm: "wide", window: {}, pieces: { stage: true, curtain: "red" }, colours: { wall: "blue" } } });
    const p = cleanPieces(raw)!;
    expect(p.widthCm).toBe(6000);
    expect(p.heightCm).toBe(220);
    expect(p.hall!.roofRise).toBe(0.7);
    expect(p.hall!.bayCm).toBe(VILLAGE_HALL.bayCm);
    expect(p.hall!.pieces.stage).toBe(true);
    expect(p.hall!.pieces.courtLines).toBe(false);
    expect(p.hall!.pieces.windows).toBe("none");
    expect(p.hall!.pieces.curtain).toBe("#6e1016");
    expect(p.hall!.colours.wall).toBe(VILLAGE_HALL.colours.wall);
  });

  it("cleans a garden, keeping only #RRGGBB flowers", () => {
    const p = cleanPieces({ kind: "garden", name: "Lawn", widthCm: 1200, depthCm: 800, heightCm: 500, hall: null, garden: { bedCm: 150, pathDeg: -60, flowers: ["#ff0000", "pink"], pieces: { path: false, shrubs: true, trees: false }, colours: { leaf: ["#2f6b2a", "x"] } } })!;
    expect(p.garden!.flowers).toEqual(["#ff0000"]);
    expect(p.garden!.colours.leaf).toEqual(["#2f6b2a"]);
    expect(p.garden!.colours.lawn).toBe(FLOWER_GARDEN.colours.lawn);
    expect(p.garden!.pieces).toEqual({ path: false, shrubs: true, trees: false });
  });

  it("refuses something that is not a hall or a garden", () => {
    expect(cleanPieces({ kind: "castle" })).toBeNull();
    expect(cleanPieces(null)).toBeNull();
  });
});

describe("a venue read from a photo, drawn by the kit", () => {
  const pieces = cleanPieces(hallAnswer())!;

  it("wins over a built-in look, and a venue model wins over it", () => {
    const space = piecesSpace(pieces);
    const kit = kitOf(space) as HallKit;
    expect(kit.type).toBe("hall");
    expect(kit.name).toBe("Community hall");
    expect(kit.colours.wall).toBe("#bcd4e6");
    expect(kitOf({ ...space, kit: "flower-garden" })?.type).toBe("hall");
    expect(kitOf({ ...space, venueModel: "/models/sample-hall.glb" })).toBeNull();
    expect(kitOf(space)).toBe(kit); // cached per stored object, so the 3D view is not rebuilt for nothing
  });

  it("puts windows on the walls Claude saw them on", () => {
    const space = piecesSpace(pieces);
    const both = kitParts(kitOf(space) as HallKit, space).filter((p) => p.element === "window");
    expect(both.filter((p) => p.xCm < 0)).toHaveLength(both.length / 2);
    expect(both.filter((p) => p.xCm > 0).every((p) => p.rotationDeg === 90)).toBe(true);
    const none = cleanPieces(hallAnswer({ hall: { ...hallAnswer().hall, pieces: { ...hallAnswer().hall.pieces, windows: "none" } } }))!;
    expect(kitParts(piecesKit(none) as HallKit, piecesSpace(none)).some((p) => p.element === "window")).toBe(false);
  });

  it("leaves the village hall as it was: windows on the left only", () => {
    const parts = kitParts(VILLAGE_HALL, VILLAGE_HALL.space).filter((p) => p.element === "window");
    expect(parts.length).toBeGreaterThan(0);
    expect(parts.every((p) => p.xCm < 0 && p.rotationDeg === 270)).toBe(true);
  });

  it("draws a garden without the path, shrubs or trees when Claude did not see them", () => {
    const g = cleanPieces({ kind: "garden", widthCm: 1200, depthCm: 800, heightCm: 500, garden: { pieces: { path: false, shrubs: false, trees: false } } })!;
    const layout = gardenLayout(piecesKit(g) as typeof FLOWER_GARDEN, piecesSpace(g));
    expect(layout.stones).toHaveLength(0);
    expect(layout.plants.every((p) => p.kind === "flower")).toBe(true);
    expect(gardenLayout(FLOWER_GARDEN, FLOWER_GARDEN.space).stones.length).toBeGreaterThan(0);
  });

  it("says which pieces it has", () => {
    expect(piecesSummary(pieces)).toContain("stage with curtains");
    expect(piecesSummary(pieces)).toContain("windows on both sides");
  });
});

describe("checking an answer and a change", () => {
  it("needs the settings for the kind it names", () => {
    expect(checkPieces(hallAnswer({ hall: null })).ok).toBe(false);
    expect(checkPieces(hallAnswer()).ok).toBe(true);
  });

  it("takes the previous answer back with a change, and refuses a broken one", () => {
    const body = { photos: [{ direction: "front", mediaType: "image/jpeg", data: PIXEL }], sizes, notes: "" };
    const ok = readVisionRequest<VenuePieces>({ ...body, previous: hallAnswer(), change: "green curtains" }, readPiecesPrevious);
    expect(ok.ok && ok.req.previous?.kind).toBe("hall");
    expect(readVisionRequest<VenuePieces>({ ...body, previous: { kind: "castle" }, change: "x" }, readPiecesPrevious).ok).toBe(false);
    expect(readVisionRequest<VenuePieces>({ ...body, previous: hallAnswer() }, readPiecesPrevious).ok).toBe(false);
  });
});

describe("POST /api/vision/pieces", () => {
  let server: Server;
  let seen: { headers: Record<string, unknown>; body: Record<string, unknown> } | null = null;
  let answer: { status: number; json: unknown } = { status: 200, json: {} };

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        seen = { headers: req.headers, body: JSON.parse(raw) };
        res.writeHead(answer.status, { "content-type": "application/json" });
        res.end(JSON.stringify(answer.json));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_API_KEY;
  });

  const call = async (origin = "http://localhost:3000") => {
    const { POST } = await import("@/app/api/vision/pieces/route");
    const req = new Request("http://localhost:3000/api/vision/pieces", {
      method: "POST",
      headers: { "content-type": "application/json", origin, host: "localhost:3000" },
      body: JSON.stringify({ photos: [{ direction: "front", mediaType: "image/jpeg", data: PIXEL }], sizes, notes: "" }),
    });
    return POST(req);
  };
  const message = (text: string, stop = "end_turn") => ({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-5",
    content: [{ type: "text", text }],
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 2000, output_tokens: 1500 },
  });

  it("says plainly when the server has no API key", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const res = await call();
    expect(res.status).toBe(503);
  });

  it("refuses a call from another site", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    expect((await call("https://elsewhere.example")).status).toBe(403);
  });

  it("refuses a visitor who is not signed in, before any paid call", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    auth.signedIn = false;
    try {
      expect((await call()).status).toBe(401);
    } finally {
      auth.signedIn = true;
    }
  });

  it("asks for the pieces schema with the photo and returns the cleaned pieces and the cost", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    answer = { status: 200, json: message(JSON.stringify(hallAnswer())) };
    const res = await call();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.pieces.hall.pieces.windows).toBe("both");
    expect(json.costUsd).toBeCloseTo(0.019, 6);
    const body = seen!.body as { model: string; system: string; output_config: { effort: string; format: { type: string; schema: { properties: Record<string, unknown> } } }; messages: { content: { type: string }[] }[] };
    expect(body.model).toBe("claude-sonnet-5-5");
    expect(body.output_config.format.type).toBe("json_schema");
    expect(Object.keys(body.output_config.format.schema.properties)).toEqual(["kind", "name", "sizeNote", "widthCm", "depthCm", "heightCm", "hall", "garden"]);
    expect(body.system).toContain("the builder does all the drawing");
    expect(body.messages[0].content.some((b) => b.type === "image")).toBe(true);
  });

  it("turns a refusal and a hall without its settings into messages for the planner", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    answer = { status: 200, json: message("", "refusal") };
    expect((await call()).status).toBe(422);
    answer = { status: 200, json: message(JSON.stringify(hallAnswer({ hall: null }))) };
    const res = await call();
    expect(res.status).toBe(502);
    expect((await res.json()).message).toContain("left out the hall");
  });
});
