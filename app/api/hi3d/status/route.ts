import { NextResponse } from "next/server";
import { guarded, noStore } from "@/lib/hi3d/http";
import { MAX_CREDITS, connection } from "@/lib/hi3d/server";

/** Is Hi3D connected, and how many credits are left? The balance check is free. */
export async function GET(req: Request) {
  return guarded(req, async () => NextResponse.json({ ...(await connection()), maxCredits: MAX_CREDITS }, { headers: noStore }));
}
