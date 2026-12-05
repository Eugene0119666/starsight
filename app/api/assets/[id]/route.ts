import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { WorkspaceError, deleteAssetForUser, renameAssetForUser } from "@/lib/workspace-server";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { name?: unknown } | null;
  if (typeof body?.name !== "string") {
    return NextResponse.json({ error: "bad_request", message: "Provide a valid asset name." }, { status: 400, headers: noStoreHeaders });
  }
  try {
    const asset = await renameAssetForUser(auth.user.id, id, body.name);
    return NextResponse.json({ asset }, { headers: noStoreHeaders });
  } catch (e) {
    if (e instanceof WorkspaceError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: e.status, headers: noStoreHeaders });
    }
    throw e;
  }
}

export async function DELETE(req: Request, ctx: Ctx) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  try {
    await deleteAssetForUser(auth.user.id, id);
    return NextResponse.json({ ok: true }, { headers: noStoreHeaders });
  } catch (e) {
    if (e instanceof WorkspaceError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: e.status, headers: noStoreHeaders });
    }
    throw e;
  }
}
