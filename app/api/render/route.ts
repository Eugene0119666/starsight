import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";

/**
 * AI concept / render endpoint — placeholder for M2, gated behind authenticated workspace session.
 */
export async function POST(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ status: "not_configured" }, { status: 501, headers: noStoreHeaders });
}
