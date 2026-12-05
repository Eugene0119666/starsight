import { NextResponse } from "next/server";
import { TASK_ID_RE } from "@/lib/hi3d/core";
import { fail, guarded, noStore } from "@/lib/hi3d/http";
import { taskState } from "@/lib/hi3d/server";

type Ctx = { params: Promise<{ id: string }> };

/** How far along Hi3D is with a model, and when to ask again. Free. */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return guarded(req, async () => (TASK_ID_RE.test(id) ? NextResponse.json(await taskState(id), { headers: noStore }) : fail(400, "bad_task", "Unknown task.")));
}
