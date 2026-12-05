import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { getCreditSummary, listJobsForUser, listLedgerForUser } from "@/lib/credits/server";

/** GET /api/credits/me — returns the signed-in planner's own Starsight quota balance, generation jobs, and ledger history. */
export async function GET(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const [credits, jobs, ledger] = await Promise.all([
    getCreditSummary(auth.user.id),
    listJobsForUser(auth.user.id),
    listLedgerForUser(auth.user.id),
  ]);
  return NextResponse.json({ credits, jobs, ledger }, { headers: noStoreHeaders });
}
