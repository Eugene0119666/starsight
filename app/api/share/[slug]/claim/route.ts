import { NextResponse, type NextRequest } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { SLUG_RE, claimLegacyShare } from "@/lib/share-server";

/**
 * POST /api/share/[slug]/claim
 * Explicitly migrates write ownership of a legacy unmigrated proposal (`owner_user_id IS NULL`)
 * to the authenticated user ONLY after verifying proof of the legacy owner's browser token.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

  const { slug } = await ctx.params;
  if (!SLUG_RE.test(slug)) {
    return NextResponse.json({ error: "bad_slug", message: "Invalid proposal link." }, { status: 400, headers: noStoreHeaders });
  }

  const body = (await req.json().catch(() => null)) as { legacyToken?: unknown } | null;
  const legacyToken = typeof body?.legacyToken === "string" ? body.legacyToken : req.headers.get("x-legacy-share-token");

  const res = await claimLegacyShare(slug, auth.user.id, legacyToken);
  if (res.status === "claimed" || res.status === "already_owner") {
    return NextResponse.json({ ok: true, status: res.status }, { headers: noStoreHeaders });
  }
  if (res.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Proposal not found." }, { status: 404, headers: noStoreHeaders });
  }
  if (res.status === "already_owned_other") {
    return NextResponse.json(
      { error: "not_owner", message: "This proposal already belongs to another account." },
      { status: 403, headers: noStoreHeaders },
    );
  }
  return NextResponse.json(
    { error: "invalid_legacy_token", message: "The legacy browser token does not match the original owner of this proposal." },
    { status: 403, headers: noStoreHeaders },
  );
}
