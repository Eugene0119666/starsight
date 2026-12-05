import { NextResponse } from "next/server";
import { libraryMode } from "./library-store";
import { libraryKeySet, ownerOf } from "./owner";

/** Shared by the /api/library routes: who is asking, and plain JSON errors. */

export const noStore = { "Cache-Control": "no-store" };
export const fail = (status: number, error: string, message: string) => NextResponse.json({ error, message }, { status, headers: noStore });
export const ok = (body: unknown) => NextResponse.json(body, { headers: noStore });

const MESSAGES: Record<string, string> = {
  bad_json: "The request was not readable.",
  bad_id: "That asset or template id is not valid.",
  bad_kind: "Only photos and GLB models can be saved.",
  bad_name: "Names must be 1 to 60 characters.",
  bad_type: "Use a PNG, JPG or WebP photo, or a GLB model.",
  too_large: "The file is larger than the library takes, or not the size it says.",
  full: "The library is full. Delete some assets first.",
  bad_url: "The upload did not land in this library's folder.",
  not_uploaded: "The file has not reached storage yet. Try again.",
  not_glb: "That file is not a GLB 3D model.",
  wrong_hash: "The file is not the one its id names.",
  bad_event: "The template's event is not readable.",
  bad_items: "The template's items are not readable.",
  too_many: "There are too many templates. Delete some first.",
  not_found: "Not in the library.",
};
export const refuse = (code: string, status = 400) => fail(status, code, MESSAGES[code] ?? "The library refused this.");

/** The owner, or the reason this request cannot use the library. */
export function gate(req: Request): { owner: string } | { res: NextResponse } {
  if (!libraryKeySet()) return { res: fail(403, "off", "The library is off on this server. Set STUDIO_KEY or HI3D_ADMIN_KEY (16 characters or more).") };
  if (libraryMode() === "off") return { res: fail(503, "storage", "The library needs DATABASE_URL and BLOB_READ_WRITE_TOKEN on this server.") };
  const owner = ownerOf(req);
  if (!owner) return { res: fail(403, "key", "Type the studio key on the Assets page to use the library from this browser.") };
  return { owner };
}
