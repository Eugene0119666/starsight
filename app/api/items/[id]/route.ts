import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { MAX_BODY_BYTES } from "@/lib/share-server";
import { RECORD_ID_RE, WorkspaceError, deleteItemForUser, getItemForUser, upsertItemForUser } from "@/lib/workspace-server";
import type { Item } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

function isItemObject(x: unknown, id: string): x is Item {
  if (!x || typeof x !== "object") return false;
  const it = x as Partial<Item>;
  return (
    it.id === id &&
    typeof it.name === "string" &&
    typeof it.vendor === "string" &&
    typeof it.widthCm === "number" &&
    typeof it.depthCm === "number" &&
    typeof it.heightCm === "number" &&
    typeof it.priceSen === "number"
  );
}

export async function GET(req: Request, ctx: Ctx) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!RECORD_ID_RE.test(id)) return NextResponse.json({ error: "bad_id" }, { status: 400, headers: noStoreHeaders });
  const item = await getItemForUser(auth.user.id, id);
  if (!item) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStoreHeaders });
  return NextResponse.json({ item }, { headers: noStoreHeaders });
}

export async function PUT(req: Request, ctx: Ctx) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!RECORD_ID_RE.test(id)) return NextResponse.json({ error: "bad_id" }, { status: 400, headers: noStoreHeaders });
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return NextResponse.json({ error: "too_large" }, { status: 413, headers: noStoreHeaders });
  let body: { item?: unknown };
  try {
    body = JSON.parse(text) as { item?: unknown };
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400, headers: noStoreHeaders });
  }
  const candidate = body.item ?? body;
  if (!isItemObject(candidate, id)) {
    return NextResponse.json({ error: "bad_item" }, { status: 400, headers: noStoreHeaders });
  }
  try {
    const saved = await upsertItemForUser(auth.user.id, candidate);
    return NextResponse.json({ item: saved }, { headers: noStoreHeaders });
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
  if (!RECORD_ID_RE.test(id)) return NextResponse.json({ error: "bad_id" }, { status: 400, headers: noStoreHeaders });
  await deleteItemForUser(auth.user.id, id);
  return NextResponse.json({ ok: true }, { headers: noStoreHeaders });
}
