import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { MAX_BODY_BYTES } from "@/lib/share-server";
import { RECORD_ID_RE, WorkspaceError, deleteEventForUser, getEventForUser, upsertEventForUser } from "@/lib/workspace-server";
import type { WeddingEvent } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

function isEventObject(x: unknown, id: string): x is WeddingEvent {
  if (!x || typeof x !== "object") return false;
  const e = x as Partial<WeddingEvent>;
  return (
    e.id === id &&
    typeof e.couple === "string" &&
    Array.isArray(e.placements) &&
    Array.isArray(e.lines) &&
    !!e.space &&
    typeof e.space.widthCm === "number" &&
    !!e.share
  );
}

export async function GET(req: Request, ctx: Ctx) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!RECORD_ID_RE.test(id)) return NextResponse.json({ error: "bad_id" }, { status: 400, headers: noStoreHeaders });
  const event = await getEventForUser(auth.user.id, id);
  if (!event) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStoreHeaders });
  return NextResponse.json({ event }, { headers: noStoreHeaders });
}

export async function PUT(req: Request, ctx: Ctx) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!RECORD_ID_RE.test(id)) return NextResponse.json({ error: "bad_id" }, { status: 400, headers: noStoreHeaders });
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return NextResponse.json({ error: "too_large" }, { status: 413, headers: noStoreHeaders });
  let body: { event?: unknown };
  try {
    body = JSON.parse(text) as { event?: unknown };
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400, headers: noStoreHeaders });
  }
  const candidate = body.event ?? body;
  if (!isEventObject(candidate, id)) {
    return NextResponse.json({ error: "bad_event" }, { status: 400, headers: noStoreHeaders });
  }
  try {
    const saved = await upsertEventForUser(auth.user.id, candidate);
    return NextResponse.json({ event: saved }, { headers: noStoreHeaders });
  } catch (e) {
    if (e instanceof WorkspaceError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: e.status, headers: noStoreHeaders });
    }
    throw e;
  }
}

export async function DELETE(req: Request, ctx: Ctx) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!RECORD_ID_RE.test(id)) return NextResponse.json({ error: "bad_id" }, { status: 400, headers: noStoreHeaders });
  await deleteEventForUser(auth.user.id, id);
  return NextResponse.json({ ok: true }, { headers: noStoreHeaders });
}
