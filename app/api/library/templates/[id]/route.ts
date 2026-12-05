import type { NextRequest } from "next/server";
import { MAX_TEMPLATES, TEMPLATE_ID_RE, TEMPLATE_MAX_BYTES, readTemplate } from "@/lib/library";
import { gate, ok, refuse } from "@/lib/server/library-http";
import { countTemplates, getTemplate, removeTemplate, saveTemplate } from "@/lib/server/library-store";

/** One owner-scoped event template: GET to start an event from, PUT to save, DELETE to remove. */

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, ctx: Ctx) {
  const g = await gate(req);
  if ("res" in g) return g.res;
  const { id } = await ctx.params;
  const t = TEMPLATE_ID_RE.test(id) ? await getTemplate(g.owner, id) : null;
  return t ? ok(t) : refuse("not_found", 404);
}

export async function PUT(req: NextRequest, ctx: Ctx) {
  const g = await gate(req);
  if ("res" in g) return g.res;
  const { id } = await ctx.params;
  if (Number(req.headers.get("content-length") ?? 0) > TEMPLATE_MAX_BYTES) return refuse("too_large", 413);
  const text = await req.text();
  if (text.length > TEMPLATE_MAX_BYTES) return refuse("too_large", 413);
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    return refuse("bad_json");
  }
  const t = readTemplate(body, id, Date.now());
  if ("error" in t) return refuse(t.error);
  if ((await countTemplates(g.owner, id)) >= MAX_TEMPLATES) return refuse("too_many", 409);
  const had = await getTemplate(g.owner, id);
  await saveTemplate(g.owner, { ...t, createdAt: had?.createdAt ?? t.createdAt });
  return ok({ ok: true });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const g = await gate(req);
  if ("res" in g) return g.res;
  const { id } = await ctx.params;
  await removeTemplate(g.owner, id);
  return ok({ ok: true });
}
