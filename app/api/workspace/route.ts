import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { getWorkspaceForUser } from "@/lib/workspace-server";

/** GET /api/workspace — returns the authenticated user's own events and items (persisted in Neon). */
export async function GET(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const workspace = await getWorkspaceForUser(auth.user.id);
  return NextResponse.json(workspace, { headers: noStoreHeaders });
}
