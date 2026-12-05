import { NextResponse, type NextRequest } from "next/server";
import { requireApiAdmin } from "@/lib/auth/guards";
import { Hi3dError } from "@/lib/hi3d/core";
import { publicOrigin } from "@/lib/hi3d/http";
import { finishSignIn } from "@/lib/hi3d/server";

/**
 * GET /api/hi3d/callback
 * Admin-only OAuth callback for Hi3D MCP. Requires an active admin session matching the admin
 * who initiated Connect Hi3D, and consumes the one-time OAuth state atomically before token exchange.
 */
export async function GET(req: NextRequest) {
  const origin = publicOrigin(req);
  const auth = await requireApiAdmin(req);
  if (!auth.ok) {
    const status = auth.response.status;
    if (status === 401) {
      const login = new URL("/login", origin);
      login.searchParams.set("next", "/admin/hi3d");
      return NextResponse.redirect(login);
    }
    const denied = new URL("/", origin);
    denied.searchParams.set("error", "admin_required");
    return NextResponse.redirect(denied);
  }

  const q = req.nextUrl.searchParams;
  const back = new URL("/admin/hi3d", origin);
  const code = q.get("code");
  const state = q.get("state");
  if (q.get("error") || !code || !state) {
    back.searchParams.set("hi3d", "cancelled");
    return NextResponse.redirect(back);
  }
  try {
    await finishSignIn(code.slice(0, 2000), state.slice(0, 200), auth.user.id);
    back.searchParams.set("hi3d", "connected");
  } catch (e) {
    back.searchParams.set("hi3d", "failed");
    if (e instanceof Hi3dError) back.searchParams.set("why", e.message);
  }
  return NextResponse.redirect(back);
}
