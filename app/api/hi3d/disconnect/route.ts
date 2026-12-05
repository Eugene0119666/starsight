import { NextResponse } from "next/server";
import { guardedAdmin, noStore } from "@/lib/hi3d/http";
import { disconnect } from "@/lib/hi3d/server";

/** POST /api/hi3d/disconnect — Admin-only. Revokes and removes the server-side encrypted Hi3D sign-in. */
export async function POST(req: Request) {
  return guardedAdmin(req, async () => {
    await disconnect();
    return NextResponse.json({ ok: true }, { headers: noStore });
  });
}
