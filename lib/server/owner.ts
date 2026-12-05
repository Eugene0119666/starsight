import { createHash } from "node:crypto";
import { mayUse } from "../hi3d/core";

/**
 * Whose library a request reads and writes. For now one studio shares one library: a browser joins it with the
 * studio key (STUDIO_KEY, else HI3D_ADMIN_KEY), typed once on the Assets page, the same key that unlocks Hi3D.
 *
 * When user accounts arrive, return the signed-in user's id here (and their folder below): the library store and
 * routes take the owner from this function only.
 */

export const STUDIO = "studio";

const studioKey = () => process.env.STUDIO_KEY || process.env.HI3D_ADMIN_KEY || "";

/** The library is on when the server has a studio key to check. */
export const libraryKeySet = () => studioKey().length >= 16;

/** The owner this request acts for, or null when it carries no valid studio key. */
export function ownerOf(req: Request): string | null {
  return mayUse(studioKey(), req.headers.get("x-studio-key")) ? STUDIO : null;
}

/**
 * The owner's folder in Blob. Blob files are public to anyone who has their URL, so the folder is a hash salted with
 * the studio key: people outside cannot work out where the files are.
 */
export const ownerFolder = (owner: string) => createHash("sha256").update(`protodrop-library:${owner}:${studioKey()}`).digest("hex").slice(0, 24);
