import { NextResponse, type NextRequest } from "next/server";
import { SLUG_RE, addShareFeedbackForRevision } from "@/lib/share-server";

const noStore = { "Cache-Control": "no-store" };

/**
 * POST: guest approves or asks for changes on a specific published proposal and revision.
 * Body: { name, decision: "approve" | "changes", note, revision }.
 * Rejects stale revisions with 409 so a guest never accidentally approves an outdated version.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  if (!SLUG_RE.test(slug)) return NextResponse.json({ error: "bad_slug" }, { status: 400, headers: noStore });
  let body: { name?: unknown; decision?: unknown; note?: unknown; revision?: unknown };
  try {
    body = (await req.json()) as { name?: unknown; decision?: unknown; note?: unknown; revision?: unknown };
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400, headers: noStore });
  }
  const decision = body.decision === "approve" || body.decision === "changes" ? body.decision : null;
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : "";
  if (!decision) return NextResponse.json({ error: "bad_decision" }, { status: 400, headers: noStore });
  if (decision === "changes" && !note) return NextResponse.json({ error: "note_required" }, { status: 400, headers: noStore });

  if (typeof body.revision !== "number" || !Number.isInteger(body.revision) || body.revision < 1) {
    return NextResponse.json(
      { error: "revision_required", message: "Reload the proposal page to confirm the latest revision before responding." },
      { status: 400, headers: noStore },
    );
  }

  const res = await addShareFeedbackForRevision(slug, { name, decision, note }, body.revision);
  if (res.status === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  if (res.status === "stale_revision") {
    return NextResponse.json(
      {
        error: "stale_revision",
        currentRevision: res.currentRevision,
        message: "Your planner updated this proposal while you were viewing it. Reload to review the latest version before responding.",
      },
      { status: 409, headers: noStore },
    );
  }
  return NextResponse.json({ ok: true, revision: res.snapshot.revision, feedback: res.snapshot.feedback }, { headers: noStore });
}
