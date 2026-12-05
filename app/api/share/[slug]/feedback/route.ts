import { NextResponse, type NextRequest } from "next/server";
import { SLUG_RE, addShareFeedback } from "@/lib/share-server";

const noStore = { "Cache-Control": "no-store" };

/** POST: the client approves or asks for changes. Body: { name, decision: "approve" | "changes", note }. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  if (!SLUG_RE.test(slug)) return NextResponse.json({ error: "bad_slug" }, { status: 400, headers: noStore });
  let body: { name?: unknown; decision?: unknown; note?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400, headers: noStore });
  }
  const decision = body.decision === "approve" || body.decision === "changes" ? body.decision : null;
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : "";
  if (!decision) return NextResponse.json({ error: "bad_decision" }, { status: 400, headers: noStore });
  if (decision === "changes" && !note) return NextResponse.json({ error: "note_required" }, { status: 400, headers: noStore });
  const snap = await addShareFeedback(slug, { name, decision, note });
  if (!snap) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  return NextResponse.json({ ok: true, feedback: snap.feedback }, { headers: noStore });
}
