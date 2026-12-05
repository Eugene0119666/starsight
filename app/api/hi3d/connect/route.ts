import { NextResponse } from "next/server";
import { guarded, noStore, publicOrigin } from "@/lib/hi3d/http";
import { beginSignIn } from "@/lib/hi3d/server";

/** POST: returns Hi3D's sign-in page for the browser to open. The planner signs in there, never in this app. */
export async function POST(req: Request) {
  return guarded(req, async () => NextResponse.json({ url: await beginSignIn(`${publicOrigin(req)}/api/hi3d/callback`) }, { headers: noStore }));
}
