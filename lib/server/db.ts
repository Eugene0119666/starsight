import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

/**
 * Postgres (Neon) when DATABASE_URL is set, which a Vercel deployment needs: its functions keep no memory or files
 * between requests. Without it the app keeps client pages in memory and the rest in .data, which suits a laptop demo.
 * Neon's HTTP driver opens no connection pool, so each query is one short HTTPS call.
 */

export const hasDb = () => !!process.env.DATABASE_URL;

let ready: Promise<NeonQueryFunction<false, false>> | null = null;

/**
 * The query function, after making sure the app's tables exist. Tables start with pd_ so they sit beside others.
 * Use it as `const sql = await db(); await sql\`...\``: written inline as `(await db())\`...\``, the production
 * build's minifier drops the brackets and the query fails.
 */
export function db(): Promise<NeonQueryFunction<false, false>> {
  ready ??= (async () => {
    const sql = neon(process.env.DATABASE_URL!);
    await sql`CREATE TABLE IF NOT EXISTS pd_shares (slug text PRIMARY KEY, owner text NOT NULL, snapshot jsonb NOT NULL, updated_at bigint NOT NULL)`;
    await sql`CREATE TABLE IF NOT EXISTS pd_share_feedback (slug text NOT NULL, at bigint NOT NULL, name text NOT NULL, decision text NOT NULL, note text NOT NULL, PRIMARY KEY (slug, at, name, decision))`;
    await sql`CREATE TABLE IF NOT EXISTS pd_share_models (slug text NOT NULL, id text NOT NULL, url text NOT NULL, bytes integer NOT NULL, at bigint NOT NULL, PRIMARY KEY (slug, id))`;
    await sql`CREATE TABLE IF NOT EXISTS pd_kv (key text PRIMARY KEY, value text NOT NULL, updated_at bigint NOT NULL)`;
    // the studio library (lib/server/library-store.ts): files sit in Blob, these are the lists
    await sql`CREATE TABLE IF NOT EXISTS pd_library_assets (owner text NOT NULL, id text NOT NULL, kind text NOT NULL, name text NOT NULL, mime text NOT NULL, bytes integer NOT NULL, thumb text, url text, created_at bigint NOT NULL, PRIMARY KEY (owner, id))`;
    await sql`CREATE TABLE IF NOT EXISTS pd_library_templates (owner text NOT NULL, id text NOT NULL, name text NOT NULL, data jsonb NOT NULL, created_at bigint NOT NULL, updated_at bigint NOT NULL, PRIMARY KEY (owner, id))`;
    return sql;
  })();
  ready.catch(() => (ready = null));
  return ready;
}
