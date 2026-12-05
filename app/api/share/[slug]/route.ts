import { NextResponse, type NextRequest } from "next/server";
import { MAX_BODY_BYTES, SLUG_RE, canWrite, deleteShare, getShare, isEventPayload, missingModels, putShare } from "@/lib/share-server";
import type { Item } from "@/lib/types";

const noStore = { "Cache-Control": "no-store" };
const forbidden = () => NextResponse.json({ error: "not_owner" }, { status: 403, headers: noStore });

/** GET: the shared proposal for the client page. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const snap = SLUG_RE.test(slug) ? getShare(slug) : null;
  if (!snap) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  return NextResponse.json(snap, { headers: noStore });
}

/** PUT: the planner publishes or updates the proposal. Body: { event, items }. Header x-share-token: the planner browser's token. */
export async function PUT(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  if (!SLUG_RE.test(slug)) return NextResponse.json({ error: "bad_slug" }, { status: 400, headers: noStore });
  const token = req.headers.get("x-share-token");
  if (!canWrite(slug, token)) return forbidden();
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return NextResponse.json({ error: "too_large" }, { status: 413, headers: noStore });
  let body: { event?: unknown; items?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400, headers: noStore });
  }
  if (!isEventPayload(body.event, slug)) return NextResponse.json({ error: "bad_event" }, { status: 400, headers: noStore });
  const items = Array.isArray(body.items) ? (body.items as Item[]).filter((i) => i && typeof i.id === "string") : [];
  const snap = putShare(slug, body.event, items, token!);
  // uploaded 3D models the proposal uses and the server still needs: the planner's browser sends them next
  return NextResponse.json({ ok: true, feedback: snap.feedback, updatedAt: snap.updatedAt, missingModels: missingModels(slug) }, { headers: noStore });
}

/** DELETE: the planner unpublishes. Same token as PUT. */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  if (!SLUG_RE.test(slug)) return NextResponse.json({ error: "bad_slug" }, { status: 400, headers: noStore });
  if (!getShare(slug)) return NextResponse.json({ ok: true }, { headers: noStore });
  if (!canWrite(slug, req.headers.get("x-share-token"))) return forbidden();
  deleteShare(slug);
  return NextResponse.json({ ok: true }, { headers: noStore });
}
