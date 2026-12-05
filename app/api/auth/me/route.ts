import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { getCreditSummary } from "@/lib/credits/server";

/**
 * GET /api/auth/me
 * Returns the authenticated active user profile and their own ProtoDrop internal credit balance.
 */
export async function GET(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const credits = await getCreditSummary(auth.user.id);
  return NextResponse.json({ user: auth.user, credits }, { headers: noStoreHeaders });
}
