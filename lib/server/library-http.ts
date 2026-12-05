import "server-only";
import { NextResponse } from "next/server";
import { noStoreHeaders, requireApiUser } from "../auth/guards";

/** Shared by the /api/library template routes: authenticated session owner and plain JSON errors. */

export const noStore = noStoreHeaders;
export const fail = (status: number, error: string, message: string) => NextResponse.json({ error, message }, { status, headers: noStore });
export const ok = (body: unknown) => NextResponse.json(body, { headers: noStore });

const MESSAGES: Record<string, string> = {
  bad_json: "The request was not readable.",
  bad_id: "That template id is not valid.",
  bad_name: "Names must be 1 to 60 characters.",
  too_large: "The template is larger than the 3.5 MB limit.",
  bad_event: "The template's event is not readable.",
  bad_items: "The template's items are not readable.",
  too_many: "There are too many templates. Delete some first.",
  not_found: "Not in your templates.",
};

export const refuse = (code: string, status = 400) => fail(status, code, MESSAGES[code] ?? "The library refused this.");

/** Authenticate the caller via live server session + same-origin check; never accepts shared browser keys. */
export async function gate(req: Request): Promise<{ owner: string } | { res: NextResponse }> {
  const auth = await requireApiUser(req);
  if (!auth.ok) return { res: auth.response };
  return { owner: auth.user.id };
}
