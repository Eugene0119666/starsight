import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { listJobsForUser } from "@/lib/credits/server";

/** GET /api/hi3d/jobs — lists the signed-in user's own Hi3D generation jobs (supports cross-device resume). */
export async function GET(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const jobs = await listJobsForUser(auth.user.id);
  return NextResponse.json({ jobs }, { headers: noStoreHeaders });
}
