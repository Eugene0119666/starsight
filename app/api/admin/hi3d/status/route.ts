import { NextResponse } from "next/server";
import { guardedAdmin, noStore } from "@/lib/hi3d/http";
import { adminConnectionStatus } from "@/lib/hi3d/server";

/**
 * GET /api/admin/hi3d/status
 * Admin-only Hi3D connection overview, including the Hi3D provider account balance
 * (never exposed to planners).
 */
export async function GET(req: Request) {
  return guardedAdmin(req, async () => NextResponse.json(await adminConnectionStatus(), { headers: noStore }));
}
