import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { MODEL_PATH_RE } from "@/lib/assets";

/** GET: the 3D models shipped in public/models, listed as built-in assets. */
export async function GET() {
  const dir = path.join(process.cwd(), "public", "models");
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    /* no folder: no built-in models */
  }
  const models = await Promise.all(
    names
      .filter((n) => MODEL_PATH_RE.test(`/models/${n}`))
      .sort()
      .map(async (n) => {
        const s = await stat(path.join(dir, n));
        return { path: `/models/${n}`, bytes: s.size, modifiedAt: Math.round(s.mtimeMs) };
      }),
  );
  return NextResponse.json({ models }, { headers: { "Cache-Control": "no-store" } });
}
