import "server-only";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

/**
 * Postgres (Neon) when DATABASE_URL is set, which a Vercel deployment needs: its functions keep no memory or files
 * between requests. Without it the app uses .data and server memory for laptop demos and Vitest.
 * Neon's HTTP driver opens no connection pool, so each query is one short HTTPS call.
 */

let testDbOverride: NeonQueryFunction<false, false> | null = null;

export const hasDb = () => !!testDbOverride || !!process.env.DATABASE_URL;

let ready: Promise<NeonQueryFunction<false, false>> | null = null;
let readyUrl: string | undefined;

/** Test-only hook to exercise Neon transaction/SQL logic in Vitest without live database network calls. */
export function setDbForTests(mock: NeonQueryFunction<false, false> | null) {
  testDbOverride = mock;
  ready = null;
  readyUrl = undefined;
}

/**
 * The query function, after making sure the app's tables exist. Tables start with pd_ so they sit beside others.
 * Use it as `const sql = await db(); await sql\`...\``: written inline as `(await db())\`...\``, the production
 * build's minifier drops the brackets and the query fails.
 */
export function db(): Promise<NeonQueryFunction<false, false>> {
  if (testDbOverride) return Promise.resolve(testDbOverride);
  const url = process.env.DATABASE_URL!;
  if (readyUrl !== url) {
    ready = null;
    readyUrl = url;
  }
  ready ??= (async () => {
    const sql = neon(url);

    // Core identity & revocable sessions
    await sql`CREATE TABLE IF NOT EXISTS pd_users (
      id text PRIMARY KEY,
      google_sub text UNIQUE NOT NULL,
      email text NOT NULL,
      email_verified boolean NOT NULL DEFAULT true,
      name text NOT NULL,
      avatar_url text,
      role text NOT NULL CHECK (role IN ('planner', 'admin')),
      status text NOT NULL CHECK (status IN ('active', 'suspended')),
      workspace_seeded boolean NOT NULL DEFAULT false,
      created_at bigint NOT NULL,
      updated_at bigint NOT NULL,
      last_login_at bigint NOT NULL
    )`;
    await sql`CREATE INDEX IF NOT EXISTS pd_users_email_idx ON pd_users (lower(email))`;
    await sql`ALTER TABLE pd_users ADD COLUMN IF NOT EXISTS studio_name text`;
    await sql`ALTER TABLE pd_users ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'free'`;

    await sql`CREATE TABLE IF NOT EXISTS pd_sessions (
      id text PRIMARY KEY,
      user_id text NOT NULL REFERENCES pd_users(id) ON DELETE CASCADE,
      token_hash text UNIQUE NOT NULL,
      created_at bigint NOT NULL,
      expires_at bigint NOT NULL,
      last_seen_at bigint NOT NULL,
      revoked_at bigint
    )`;
    await sql`CREATE INDEX IF NOT EXISTS pd_sessions_user_idx ON pd_sessions (user_id)`;

    // Owner-scoped planner workspace (events, vendor items, private assets)
    await sql`CREATE TABLE IF NOT EXISTS pd_events (
      owner_user_id text NOT NULL REFERENCES pd_users(id) ON DELETE CASCADE,
      id text NOT NULL,
      data jsonb NOT NULL,
      created_at bigint NOT NULL,
      updated_at bigint NOT NULL,
      PRIMARY KEY (owner_user_id, id)
    )`;

    await sql`CREATE TABLE IF NOT EXISTS pd_items (
      owner_user_id text NOT NULL REFERENCES pd_users(id) ON DELETE CASCADE,
      id text NOT NULL,
      data jsonb NOT NULL,
      created_at bigint NOT NULL,
      updated_at bigint NOT NULL,
      PRIMARY KEY (owner_user_id, id)
    )`;

    await sql`CREATE TABLE IF NOT EXISTS pd_assets (
      owner_user_id text NOT NULL REFERENCES pd_users(id) ON DELETE CASCADE,
      id text NOT NULL,
      kind text NOT NULL CHECK (kind IN ('photo', 'model')),
      name text NOT NULL,
      mime text NOT NULL,
      bytes integer NOT NULL,
      thumb text,
      storage_key text NOT NULL,
      created_at bigint NOT NULL,
      updated_at bigint NOT NULL,
      PRIMARY KEY (owner_user_id, id)
    )`;
    // Venue models carry the venue's hire price (Assets → Venue); additive, so older rows stay valid
    await sql`ALTER TABLE pd_assets ADD COLUMN IF NOT EXISTS venue_price_sen integer`;

    await sql`CREATE TABLE IF NOT EXISTS pd_private_blobs (
      path text PRIMARY KEY,
      owner_user_id text NOT NULL,
      content_type text NOT NULL,
      bytes integer NOT NULL,
      data_base64 text NOT NULL,
      updated_at bigint NOT NULL
    )`;

    // Published guest proposals (additive migration preserves existing rows and legacy read links)
    await sql`CREATE TABLE IF NOT EXISTS pd_shares (slug text PRIMARY KEY, owner text NOT NULL, snapshot jsonb NOT NULL, updated_at bigint NOT NULL)`;
    await sql`ALTER TABLE pd_shares ADD COLUMN IF NOT EXISTS owner_user_id text`;
    await sql`ALTER TABLE pd_shares ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1`;
    await sql`ALTER TABLE pd_shares ADD COLUMN IF NOT EXISTS event_id text`;
    await sql`CREATE INDEX IF NOT EXISTS pd_shares_owner_user_idx ON pd_shares (owner_user_id)`;

    await sql`CREATE TABLE IF NOT EXISTS pd_share_feedback (slug text NOT NULL, at bigint NOT NULL, name text NOT NULL, decision text NOT NULL, note text NOT NULL, PRIMARY KEY (slug, at, name, decision))`;
    await sql`ALTER TABLE pd_share_feedback ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1`;

    await sql`CREATE TABLE IF NOT EXISTS pd_share_models (slug text NOT NULL, id text NOT NULL, url text NOT NULL, bytes integer NOT NULL, at bigint NOT NULL, PRIMARY KEY (slug, id))`;
    await sql`CREATE TABLE IF NOT EXISTS pd_kv (key text PRIMARY KEY, value text NOT NULL, updated_at bigint NOT NULL)`;

    // Internal StarSight generation quota accounts, quotes, jobs, and immutable ledger
    await sql`CREATE TABLE IF NOT EXISTS pd_credit_accounts (
      user_id text PRIMARY KEY REFERENCES pd_users(id) ON DELETE CASCADE,
      allowance integer NOT NULL DEFAULT 0 CHECK (allowance >= 0),
      reserved integer NOT NULL DEFAULT 0 CHECK (reserved >= 0),
      used integer NOT NULL DEFAULT 0 CHECK (used >= 0),
      updated_at bigint NOT NULL,
      CHECK (allowance >= reserved + used)
    )`;

    await sql`CREATE TABLE IF NOT EXISTS pd_hi3d_quotes (
      quote_id text PRIMARY KEY,
      user_id text NOT NULL REFERENCES pd_users(id) ON DELETE CASCADE,
      item_id text,
      item_name text,
      prompt text NOT NULL DEFAULT '',
      credits integer NOT NULL CHECK (credits > 0),
      created_at bigint NOT NULL,
      expires_at bigint NOT NULL,
      consumed_at bigint
    )`;
    await sql`CREATE INDEX IF NOT EXISTS pd_hi3d_quotes_user_idx ON pd_hi3d_quotes (user_id)`;

    await sql`CREATE TABLE IF NOT EXISTS pd_hi3d_jobs (
      id text PRIMARY KEY,
      user_id text NOT NULL REFERENCES pd_users(id) ON DELETE CASCADE,
      quote_id text UNIQUE NOT NULL,
      item_id text,
      item_name text,
      prompt text NOT NULL DEFAULT '',
      credits_quoted integer NOT NULL CHECK (credits_quoted > 0),
      credits_reserved integer NOT NULL DEFAULT 0 CHECK (credits_reserved >= 0),
      credits_settled integer NOT NULL DEFAULT 0 CHECK (credits_settled >= 0),
      credit_state text NOT NULL CHECK (credit_state IN ('reserved', 'settled', 'released')),
      provider_status text NOT NULL CHECK (provider_status IN ('submitting', 'running', 'done', 'failed', 'rejected', 'ambiguous')),
      provider_task_id text,
      last_error text,
      created_at bigint NOT NULL,
      updated_at bigint NOT NULL
    )`;
    await sql`CREATE INDEX IF NOT EXISTS pd_hi3d_jobs_user_idx ON pd_hi3d_jobs (user_id, created_at DESC)`;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS pd_hi3d_jobs_provider_task_idx ON pd_hi3d_jobs (provider_task_id) WHERE provider_task_id IS NOT NULL`;

    await sql`CREATE TABLE IF NOT EXISTS pd_credit_ledger (
      id text PRIMARY KEY,
      user_id text NOT NULL REFERENCES pd_users(id) ON DELETE CASCADE,
      actor_user_id text REFERENCES pd_users(id) ON DELETE SET NULL,
      job_id text REFERENCES pd_hi3d_jobs(id) ON DELETE SET NULL,
      event_type text NOT NULL,
      delta_allowance integer NOT NULL DEFAULT 0,
      delta_reserved integer NOT NULL DEFAULT 0,
      delta_used integer NOT NULL DEFAULT 0,
      allowance_after integer NOT NULL,
      reserved_after integer NOT NULL,
      used_after integer NOT NULL,
      available_after integer NOT NULL,
      reason text NOT NULL,
      idempotency_key text UNIQUE NOT NULL,
      created_at bigint NOT NULL
    )`;
    await sql`CREATE INDEX IF NOT EXISTS pd_credit_ledger_user_idx ON pd_credit_ledger (user_id, created_at DESC)`;

    // Owner-scoped reusable event templates (JSON only; private assets use pd_assets + private storage)
    await sql`CREATE TABLE IF NOT EXISTS pd_library_templates (
      owner text NOT NULL,
      id text NOT NULL,
      name text NOT NULL,
      data jsonb NOT NULL,
      created_at bigint NOT NULL,
      updated_at bigint NOT NULL,
      PRIMARY KEY (owner, id)
    )`;
    return sql;
  })();
  ready.catch(() => (ready = null));
  return ready;
}
