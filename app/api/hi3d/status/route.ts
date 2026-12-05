import { NextResponse } from "next/server";
import { getCreditSummary } from "@/lib/credits/server";
import { guardedUser, noStore } from "@/lib/hi3d/http";
import { plannerConnectionStatus } from "@/lib/hi3d/server";

/**
 * GET /api/hi3d/status
 * Planner-safe availability check: returns whether Hi3D is connected, the per-job credit cap,
 * and this user's own ProtoDrop quota balance. NEVER returns Hi3D's provider account balance.
 */
export async function GET(req: Request) {
  return guardedUser(req, async (user) => {
    const [status, userCredits] = await Promise.all([plannerConnectionStatus(), getCreditSummary(user.id)]);
    return NextResponse.json({ ...status, userCredits }, { headers: noStore });
  });
}
