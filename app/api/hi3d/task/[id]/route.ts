import { NextResponse } from "next/server";
import { TASK_ID_RE } from "@/lib/hi3d/core";
import { fail, guardedUser, noStore } from "@/lib/hi3d/http";
import { taskStateForUser } from "@/lib/hi3d/server";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/hi3d/task/[id] — Poll task status strictly for the initiating owner (or an admin). */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return guardedUser(req, async (user) =>
    TASK_ID_RE.test(id)
      ? NextResponse.json(await taskStateForUser(user, id), { headers: noStore })
      : fail(400, "bad_task", "Unknown task."),
  );
}
