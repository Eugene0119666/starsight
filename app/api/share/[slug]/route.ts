import { NextResponse, type NextRequest } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { getStudioName } from "@/lib/auth/profile";
import { hasDb } from "@/lib/server/db";
import {
  MAX_BODY_BYTES,
  SLUG_RE,
  canUserWriteShare,
  deleteShareForUser,
  getShare,
  getShareOwner,
  isEventPayload,
  missingModels,
  modelUpload,
  putShareForUser,
} from "@/lib/share-server";
import { promotePrivateModelsToShare } from "@/lib/workspace-server";
import type { Item } from "@/lib/types";

const forbidden = (reason: string) =>
  NextResponse.json(
    {
      error: reason === "legacy_unclaimed" ? "legacy_claim_required" : "not_owner",
      message:
        reason === "legacy_unclaimed"
          ? "This link was published before sign-in was enabled. Claim it with your original browser token or choose a new link."
          : "Another account already owns this proposal link. Pick a different link.",
    },
    { status: 403, headers: noStoreHeaders },
  );

/** GET: public read-only snapshot of a published proposal for the guest page `/e/[slug]`. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const snap = SLUG_RE.test(slug) ? await getShare(slug) : null;
  if (!snap) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStoreHeaders });
  const owner = await getShareOwner(slug);
  const studio = owner?.ownerUserId ? await getStudioName(owner.ownerUserId) : null;
  return NextResponse.json(studio ? { ...snap, studio } : snap, { headers: noStoreHeaders });
}

/** PUT: authenticated planner publishes or updates their own proposal, incrementing its published revision. */
export async function PUT(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const { slug } = await ctx.params;
  if (!SLUG_RE.test(slug)) return NextResponse.json({ error: "bad_slug" }, { status: 400, headers: noStoreHeaders });

  const writeCheck = await canUserWriteShare(slug, auth.user.id);
  if (!writeCheck.allowed) return forbidden(writeCheck.reason);

  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return NextResponse.json({ error: "too_large" }, { status: 413, headers: noStoreHeaders });

  let body: { event?: unknown; items?: unknown };
  try {
    body = JSON.parse(text) as { event?: unknown; items?: unknown };
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400, headers: noStoreHeaders });
  }
  if (!isEventPayload(body.event, slug)) return NextResponse.json({ error: "bad_event" }, { status: 400, headers: noStoreHeaders });

  const items = Array.isArray(body.items) ? (body.items as Item[]).filter((i) => i && typeof i.id === "string") : [];
  const snap = await putShareForUser(slug, body.event, items, auth.user.id);

  // Promote any explicitly referenced 3D models already stored in the owner's private server asset library
  const initialMissing = await missingModels(slug);
  const remainingMissing = initialMissing.length
    ? await promotePrivateModelsToShare(slug, auth.user.id, initialMissing)
    : [];

  return NextResponse.json(
    {
      ok: true,
      feedback: snap.feedback,
      updatedAt: snap.updatedAt,
      revision: snap.revision,
      missingModels: remainingMissing,
      modelUpload: modelUpload(),
      stored: hasDb() ? "database" : "memory",
    },
    { headers: noStoreHeaders },
  );
}

/** DELETE: authenticated owner unpublishes their own proposal and deletes its published guest models. */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const { slug } = await ctx.params;
  if (!SLUG_RE.test(slug)) return NextResponse.json({ error: "bad_slug" }, { status: 400, headers: noStoreHeaders });

  const res = await deleteShareForUser(slug, auth.user.id);
  if (res === "not_owner") return forbidden("other_owner");
  return NextResponse.json({ ok: true }, { headers: noStoreHeaders });
}
