import { NextResponse, type NextRequest } from "next/server";
import { Hi3dError } from "@/lib/hi3d/core";
import { publicOrigin } from "@/lib/hi3d/http";
import { finishSignIn } from "@/lib/hi3d/server";

/**
 * Hi3D sends the planner back here after they sign in. No admin key is needed: the one-time state value proves this
 * is the sign-in the app started.
 */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const back = new URL("/assets/hi3d", publicOrigin(req));
  const code = q.get("code");
  const state = q.get("state");
  if (q.get("error") || !code || !state) {
    back.searchParams.set("hi3d", "cancelled");
    return NextResponse.redirect(back);
  }
  try {
    await finishSignIn(code.slice(0, 2000), state.slice(0, 200));
    back.searchParams.set("hi3d", "connected");
  } catch (e) {
    back.searchParams.set("hi3d", "failed");
    if (e instanceof Hi3dError) back.searchParams.set("why", e.message);
  }
  return NextResponse.redirect(back);
}
