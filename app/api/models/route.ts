import { access, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "@/lib/auth/guards";
import { MODEL_PATH_RE, builtInThumbUrl } from "@/lib/assets";

/**
 * GET: the 3D models shipped in public/models, listed as built-in assets for signed-in workspace users, each with its
 * ready-made preview (public/thumbs) when there is one. A model without one is drawn in the browser instead.
 */
export async function GET(req: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;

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
        const thumb = builtInThumbUrl(`/models/${n}`)!;
        const hasThumb = await access(path.join(process.cwd(), "public", thumb)).then(() => true, () => false);
        return { path: `/models/${n}`, bytes: s.size, modifiedAt: Math.round(s.mtimeMs), thumb: hasThumb ? thumb : null };
      }),
  );
  return NextResponse.json({ models }, { headers: noStoreHeaders });
}
