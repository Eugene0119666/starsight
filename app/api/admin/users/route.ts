import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiAdmin } from "@/lib/auth/guards";
import { listUsersForAdmin } from "@/lib/auth/users";
import { listAllJobs, listAllLedger } from "@/lib/credits/server";

/** GET /api/admin/users — Admin-only directory of users, roles, status, credit accounts, generation history, and ledger. */
export async function GET(req: Request) {
  const auth = await requireApiAdmin(req);
  if (!auth.ok) return auth.response;
  const [users, jobs, ledger] = await Promise.all([listUsersForAdmin(), listAllJobs(100), listAllLedger(150)]);
  return NextResponse.json({ users, jobs, ledger }, { headers: noStoreHeaders });
}
