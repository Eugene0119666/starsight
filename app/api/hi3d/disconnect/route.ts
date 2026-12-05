import { NextResponse } from "next/server";
import { guarded, noStore } from "@/lib/hi3d/http";
import { disconnect } from "@/lib/hi3d/server";

/** POST: forget the Hi3D sign-in on this server and ask Hi3D to cancel it. */
export async function POST(req: Request) {
  return guarded(req, async () => {
    await disconnect();
    return NextResponse.json({ ok: true }, { headers: noStore });
  });
}
