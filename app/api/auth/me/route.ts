import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { STUDIO_NAME_MAX, getStudioName, setStudioName } from "@/lib/auth/profile";
import { getCreditSummary } from "@/lib/credits/server";

/**
 * GET /api/auth/me
 * Returns the authenticated active user profile, their studio name and their own StarSight internal credit balance.
 */
export async function GET(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const [credits, studio] = await Promise.all([getCreditSummary(auth.user.id), getStudioName(auth.user.id)]);
  return NextResponse.json({ user: auth.user, studio, credits }, { headers: noStoreHeaders });
}

/**
 * PATCH /api/auth/me  { studioName }
 * Saves the signed-in planner's studio (business) name, shown in their sidebar, on their client pages and in client messages.
 */
export async function PATCH(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const body = (await req.json().catch(() => null)) as { studioName?: unknown } | null;
  const studio = await setStudioName(auth.user.id, body?.studioName);
  if (!studio) {
    return NextResponse.json(
      { error: "bad_request", message: `Enter a studio name (up to ${STUDIO_NAME_MAX} characters).` },
      { status: 400, headers: noStoreHeaders },
    );
  }
  return NextResponse.json({ studio }, { headers: noStoreHeaders });
}
