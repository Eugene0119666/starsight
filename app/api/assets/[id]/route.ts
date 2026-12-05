import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { WorkspaceError, deleteAssetForUser, renameAssetForUser, setAssetVenuePriceForUser } from "@/lib/workspace-server";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { name?: unknown; venuePriceSen?: unknown } | null;
  const hasPrice = typeof body?.venuePriceSen === "number";
  if (typeof body?.name !== "string" && !hasPrice) {
    return NextResponse.json({ error: "bad_request", message: "Provide a valid asset name or venue price." }, { status: 400, headers: noStoreHeaders });
  }
  try {
    const asset =
      typeof body?.name === "string"
        ? await renameAssetForUser(auth.user.id, id, body.name)
        : await setAssetVenuePriceForUser(auth.user.id, id, body!.venuePriceSen as number);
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
