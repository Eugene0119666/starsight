import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiAdmin } from "@/lib/auth/guards";
import { listAllJobs, listAllLedger } from "@/lib/credits/server";

/** GET /api/admin/jobs — Admin-only view of all Hi3D generation jobs and ledger transitions across users. */
export async function GET(req: Request) {
  const auth = await requireApiAdmin(req);
  if (!auth.ok) return auth.response;
  const [jobs, ledger] = await Promise.all([listAllJobs(100), listAllLedger(150)]);
  return NextResponse.json({ jobs, ledger }, { headers: noStoreHeaders });
}
