import "server-only";
import { db, hasDb } from "../server/db";
import { readLocalState, withLocalState } from "../server/local-state";

/** Longest studio name we keep; it shows in the sidebar, on client pages and in client messages. */
export const STUDIO_NAME_MAX = 60;

/** Trim, collapse spaces and cap a typed studio name; empty means "not set". */
export function cleanStudioName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim().slice(0, STUDIO_NAME_MAX);
  return name || null;
}

/** The planner's studio (business) name, or null when they have not set one yet. */
export async function getStudioName(userId: string): Promise<string | null> {
  if (hasDb()) {
    const sql = await db();
    const rows = (await sql`SELECT studio_name FROM pd_users WHERE id = ${userId}`) as { studio_name: string | null }[];
    return rows[0]?.studio_name ?? null;
  }
  return readLocalState((s) => s.users[userId]?.studioName ?? null);
}

/** Save the planner's studio name. Returns the stored value. */
export async function setStudioName(userId: string, raw: unknown): Promise<string | null> {
  const name = cleanStudioName(raw);
  if (!name) return null;
  const now = Date.now();
  if (hasDb()) {
    const sql = await db();
    await sql`UPDATE pd_users SET studio_name = ${name}, updated_at = ${now} WHERE id = ${userId}`;
    return name;
  }
  return withLocalState((s) => {
    const u = s.users[userId];
    if (!u) return null;
    u.studioName = name;
    u.updatedAt = now;
    return name;
  });
}
