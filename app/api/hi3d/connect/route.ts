import { NextResponse } from "next/server";
import { guardedAdmin, noStore, publicOrigin } from "@/lib/hi3d/http";
import { beginSignIn } from "@/lib/hi3d/server";

/** POST /api/hi3d/connect — Admin-only. Starts Hi3D MCP OAuth bound to the initiating admin. */
export async function POST(req: Request) {
  return guardedAdmin(req, async (admin) => {
    const { url } = await beginSignIn(`${publicOrigin(req)}/api/hi3d/callback`, admin.id);
    return NextResponse.json({ url }, { headers: noStore });
  });
}
