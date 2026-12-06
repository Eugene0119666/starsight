import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { AuthUser, CreditSummary, Hi3dJobRecord } from "../auth/types";
import {
  QuotaError,
  getCreditSummary,
  getJobByTaskId,
  markJobAmbiguous,
  refundSettledJob,
  releaseJob,
  reserveCreditsForQuote,
  saveQuoteRecord,
  settleJob,
  updateJobProviderStatus,
} from "../credits/server";
import { hasDb } from "../server/db";
import {
  createPrivateSignedReadUrl,
  hasPrivateBlob,
  privateBlobExists,
  privateStorageMode,
  readPrivateFile,
  savePrivateFile,
} from "../server/files";
import { kvGet, kvSet, kvSweep, kvTake } from "../server/kv";
import { shrinkGlb } from "../server/model-shrink";
import {
  DEFAULT_MAX_CREDITS,
  GENERATION,
  HI3D_ISSUER,
  HI3D_MCP_URL,
  HI3D_SCOPES,
  Hi3dError,
  TASK_ID_RE,
  base64url,
  findField,
  glbLinks,
  readBalance,
  readQuote,
  readRpcReply,
  readTask,
  toolOutput,
  type Reference,
} from "./core";

/**
 * Server-side Hi3D MCP integration with admin-only OAuth management, encrypted server-side tokens,
 * owner-bound quotes/tasks/models, private model output storage, and atomic StarSight quota enforcement.
 *
 * Demo vs commercial distinction:
 * - In demo mode, an admin connects their Hi3D MCP account; StarSight tracks internal per-user quotas.
 * - Any public paid multi-tenant launch requires a separately authorized Hi3D API / commercial agreement
 *   because personal Hi3D credits are non-transferable.
 *
 * Encryption compatibility:
 * - New writes encrypt with AES-256-GCM using `HI3D_SECRET` (preferred, 16+ chars), else `SESSION_SECRET` (16+ chars).
 * - Existing `enc:` payloads created under the legacy `HI3D_ADMIN_KEY` remain readable as a server-only
 *   decryption fallback (NEVER accepted as an HTTP header or browser secret) and re-encrypt under the
 *   primary key on next save. Removing/rotating both `HI3D_SECRET` and the old `HI3D_ADMIN_KEY` makes
 *   prior ciphertext unreadable and requires an admin to reconnect Hi3D once.
 */

export const MAX_CREDITS = Number(process.env.HI3D_MAX_CREDITS) > 0 ? Number(process.env.HI3D_MAX_CREDITS) : DEFAULT_MAX_CREDITS;

/** On Vercel, durable multi-instance state requires DATABASE_URL (and optionally PRIVATE_BLOB_READ_WRITE_TOKEN). */
export const missingStorage = () => (process.env.VERCEL && !hasDb() ? "DATABASE_URL" : "");

/* ───────── saved encrypted connection state ───────── */

interface Client {
  clientId: string;
  redirectUri: string;
}

interface ConnectionState {
  clients: Client[];
  tokens: { access: string; refresh: string | null; expiresAt: number } | null;
  connectedAt: number | null;
  connectedBy: string | null;
}

const EMPTY: ConnectionState = { clients: [], tokens: null, connectedAt: null, connectedBy: null };
const STATE_KEY = "hi3d:connection";
const OAUTH_STATE_PREFIX = "hi3d:oauth:";
const OAUTH_STATE_TTL_MS = 15 * 60_000;
const DEV_FALLBACK_HI3D_SECRET = "protodrop-local-dev-hi3d-secret-do-not-use-in-prod";

export type EncryptionMode = "hi3d_secret" | "session_secret" | "legacy_admin_key" | "dev_fallback" | "unconfigured";

function deriveKey(prefix: string, secret: string): Buffer {
  return createHash("sha256").update(`${prefix}${secret}`).digest();
}

function primaryEncryptionKey(): { key: Buffer | null; mode: EncryptionMode } {
  const hi3dSecret = process.env.HI3D_SECRET?.trim();
  if (hi3dSecret && hi3dSecret.length >= 16) {
    return { key: deriveKey("protodrop-hi3d:", hi3dSecret), mode: "hi3d_secret" };
  }
  const sessionSecret = process.env.SESSION_SECRET?.trim();
  if (sessionSecret && sessionSecret.length >= 16) {
    return { key: deriveKey("protodrop-hi3d-session:", sessionSecret), mode: "session_secret" };
  }
  const legacySecret = process.env.HI3D_ADMIN_KEY?.trim();
  if (legacySecret && legacySecret.length >= 16) {
    return { key: deriveKey("protodrop-hi3d:", legacySecret), mode: "legacy_admin_key" };
  }
  if (process.env.NODE_ENV !== "production") {
    return { key: deriveKey("protodrop-hi3d-dev:", DEV_FALLBACK_HI3D_SECRET), mode: "dev_fallback" };
  }
  return { key: null, mode: "unconfigured" };
}

/** Candidate keys tried when reading existing encrypted connection data (supports safe migration from legacy HI3D_ADMIN_KEY). */
function candidateDecryptionKeys(): { key: Buffer; mode: EncryptionMode }[] {
  const list: { key: Buffer; mode: EncryptionMode }[] = [];
  const hi3dSecret = process.env.HI3D_SECRET?.trim();
  if (hi3dSecret) list.push({ key: deriveKey("protodrop-hi3d:", hi3dSecret), mode: "hi3d_secret" });
  const sessionSecret = process.env.SESSION_SECRET?.trim();
  if (sessionSecret) list.push({ key: deriveKey("protodrop-hi3d-session:", sessionSecret), mode: "session_secret" });
  const legacyKey = process.env.HI3D_ADMIN_KEY?.trim();
  if (legacyKey) list.push({ key: deriveKey("protodrop-hi3d:", legacyKey), mode: "legacy_admin_key" });
  if (process.env.NODE_ENV !== "production") {
    list.push({ key: deriveKey("protodrop-hi3d-dev:", DEV_FALLBACK_HI3D_SECRET), mode: "dev_fallback" });
  }
  return list;
}

function encryptPayload(json: string, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([c.update(json, "utf8"), c.final()]);
  return `enc:${[iv, c.getAuthTag(), data].map((b) => b.toString("base64")).join(".")}`;
}

function decryptPayload(raw: string, key: Buffer): string {
  const parts = raw.slice(4).split(".");
  if (parts.length !== 3) throw new Error("malformed_ciphertext");
  const [iv, tag, data] = parts.map((x) => Buffer.from(x, "base64"));
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString("utf8");
}

export async function loadConnectionState(): Promise<{
  state: ConnectionState;
  needsReconnect: boolean;
  decryptedWith: EncryptionMode | null;
}> {
  const raw = await kvGet(STATE_KEY);
  if (!raw) return { state: EMPTY, needsReconnect: false, decryptedWith: null };

  if (raw.startsWith("enc:")) {
    for (const candidate of candidateDecryptionKeys()) {
      try {
        const plain = decryptPayload(raw, candidate.key);
        const parsed = JSON.parse(plain) as Partial<ConnectionState>;
        const state: ConnectionState = {
          clients: Array.isArray(parsed.clients) ? parsed.clients : [],
          tokens: parsed.tokens ?? null,
          connectedAt: typeof parsed.connectedAt === "number" ? parsed.connectedAt : null,
          connectedBy: typeof parsed.connectedBy === "string" ? parsed.connectedBy : null,
        };
        // Transparently re-encrypt legacy-keyed payloads under the primary key when a newer primary secret is set
        const primary = primaryEncryptionKey();
        if (primary.key && candidate.mode === "legacy_admin_key" && primary.mode !== "legacy_admin_key") {
          await kvSet(STATE_KEY, encryptPayload(JSON.stringify(state), primary.key)).catch(() => {});
        }
        return { state, needsReconnect: false, decryptedWith: candidate.mode };
      } catch {
        /* try next candidate key */
      }
    }
    return { state: EMPTY, needsReconnect: true, decryptedWith: null };
  }

  try {
    const parsed = JSON.parse(raw) as Partial<ConnectionState>;
    return {
      state: {
        clients: Array.isArray(parsed.clients) ? parsed.clients : [],
        tokens: parsed.tokens ?? null,
        connectedAt: typeof parsed.connectedAt === "number" ? parsed.connectedAt : null,
        connectedBy: typeof parsed.connectedBy === "string" ? parsed.connectedBy : null,
      },
      needsReconnect: false,
      decryptedWith: null,
    };
  } catch {
    return { state: EMPTY, needsReconnect: true, decryptedWith: null };
  }
}

async function saveConnectionState(s: ConnectionState): Promise<void> {
  const primary = primaryEncryptionKey();
  if (!primary.key) {
    throw new Hi3dError("Set HI3D_SECRET or SESSION_SECRET (16+ characters) before saving Hi3D credentials.", "auth");
  }
  await kvSet(STATE_KEY, encryptPayload(JSON.stringify(s), primary.key));
}

/* ───────── admin-only Hi3D MCP OAuth (state bound to initiating admin & consumed once) ───────── */

interface AuthServer {
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
  revocation_endpoint?: string;
}

interface PendingAdminOAuth {
  adminUserId: string;
  verifier: string;
  redirectUri: string;
  clientId: string;
  at: number;
}

let meta: Promise<AuthServer> | null = null;
function authServer(): Promise<AuthServer> {
  meta ??= fetch(`${HI3D_ISSUER}/.well-known/oauth-authorization-server`, { cache: "no-store" }).then(async (r) => {
    if (!r.ok) throw new Hi3dError("Could not reach Hi3D's sign-in service.", "network");
    return (await r.json()) as AuthServer;
  });
  meta.catch(() => (meta = null));
  return meta;
}

export function resetHi3dRuntimeForTests() {
  meta = null;
  session = null;
  refreshing = null;
  mockToolCaller = null;
}

/**
 * Admin-only: start Hi3D MCP OAuth flow.
 * Binds a random one-time state in server KV strictly to `adminUserId` (PKCE S256).
 */
export async function beginSignIn(redirectUri: string, adminUserId: string): Promise<{ url: string; state: string }> {
  const as = await authServer();
  const { state: s } = await loadConnectionState();
  let client = s.clients.find((c) => c.redirectUri === redirectUri);
  if (!client) {
    const r = await fetch(as.registration_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "StarSight",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: HI3D_SCOPES.join(" "),
      }),
    });
    const body = (await r.json().catch(() => null)) as { client_id?: string } | null;
    if (!r.ok || !body?.client_id) throw new Hi3dError("Hi3D did not accept the app's registration.", "auth");
    client = { clientId: body.client_id, redirectUri };
    s.clients = [...s.clients, client];
    await saveConnectionState(s);
  }

  const verifier = base64url(randomBytes(32));
  const oauthState = base64url(randomBytes(24));
  const now = Date.now();
  await kvSweep(OAUTH_STATE_PREFIX, now - OAUTH_STATE_TTL_MS);

  const pending: PendingAdminOAuth = {
    adminUserId,
    verifier,
    redirectUri,
    clientId: client.clientId,
    at: now,
  };
  await kvSet(`${OAUTH_STATE_PREFIX}${oauthState}`, JSON.stringify(pending));

  const u = new URL(as.authorization_endpoint);
  u.search = new URLSearchParams({
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: redirectUri,
    scope: HI3D_SCOPES.join(" "),
    state: oauthState,
    code_challenge: base64url(createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
    resource: HI3D_MCP_URL,
  }).toString();

  return { url: u.toString(), state: oauthState };
}

async function tokenRequest(params: Record<string, string>) {
  const as = await authServer();
  const r = await fetch(as.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, resource: HI3D_MCP_URL }),
  });
  const body = (await r.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: number } | null;
  if (!r.ok || !body?.access_token) throw new Hi3dError("Hi3D did not accept the sign-in. Connect again.", "auth");
  return { access: body.access_token, refresh: body.refresh_token ?? null, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
}

/**
 * Admin-only: finish Hi3D MCP OAuth flow.
 * Atomically consumes one-time state (`kvTake`) BEFORE exchanging code, and rejects if the callback admin
 * does not match the initiating `adminUserId`.
 */
export async function finishSignIn(code: string, oauthState: string, adminUserId: string): Promise<void> {
  const raw = await kvTake(`${OAUTH_STATE_PREFIX}${oauthState}`);
  if (!raw) {
    throw new Hi3dError("This Hi3D sign-in link has expired or was already used. Press Connect Hi3D again.", "auth");
  }
  let pending: PendingAdminOAuth;
  try {
    pending = JSON.parse(raw) as PendingAdminOAuth;
  } catch {
    throw new Hi3dError("Invalid Hi3D sign-in state. Press Connect Hi3D again.", "auth");
  }
  if (Date.now() - pending.at > OAUTH_STATE_TTL_MS) {
    throw new Hi3dError("This Hi3D sign-in link has expired. Press Connect Hi3D again.", "auth");
  }
  if (pending.adminUserId !== adminUserId) {
    throw new Hi3dError("This Hi3D sign-in was started by a different admin account. Start Connect Hi3D from your own session.", "forbidden");
  }

  const tokens = await tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: pending.redirectUri,
    client_id: pending.clientId,
    code_verifier: pending.verifier,
  });

  const { state: s } = await loadConnectionState();
  if (!s.clients.some((c) => c.redirectUri === pending.redirectUri)) {
    s.clients = [...s.clients, { clientId: pending.clientId, redirectUri: pending.redirectUri }];
  }
  s.tokens = tokens;
  s.connectedAt = Date.now();
  s.connectedBy = adminUserId;
  session = null;
  await saveConnectionState(s);
}

let refreshing: Promise<string> | null = null;

/** A valid access token, renewed with the refresh token when about to expire. */
async function accessToken(): Promise<string> {
  const { state: s, needsReconnect } = await loadConnectionState();
  if (needsReconnect) {
    throw new Hi3dError("The saved 3D generator connection could not be read. An admin must reconnect it.", "not_connected");
  }
  if (!s.tokens) throw new Hi3dError("3D generation is not connected. Ask an admin to connect it.", "not_connected");
  if (s.tokens.expiresAt - 60_000 > Date.now()) return s.tokens.access;
  if (!s.tokens.refresh) throw new Hi3dError("The 3D generator sign-in has expired. An admin must reconnect it.", "not_connected");

  refreshing ??= (async () => {
    try {
      const { state: latest } = await loadConnectionState();
      const clientId = latest.clients.at(-1)?.clientId;
      if (!clientId || !latest.tokens?.refresh) throw new Hi3dError("An admin must reconnect the 3D generator.", "not_connected");
      const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: latest.tokens.refresh, client_id: clientId });
      latest.tokens = { ...t, refresh: t.refresh ?? latest.tokens.refresh };
      await saveConnectionState(latest);
      return t.access;
    } catch (e) {
      if (e instanceof Hi3dError && e.code === "auth") {
        const { state: latest } = await loadConnectionState();
        if (latest.tokens && latest.tokens.access !== s.tokens?.access && latest.tokens.expiresAt - 60_000 > Date.now()) {
          return latest.tokens.access;
        }
        await saveConnectionState({ ...latest, tokens: null, connectedAt: null, connectedBy: null });
        throw new Hi3dError("The 3D generator sign-in has expired. An admin must reconnect it.", "not_connected");
      }
      throw e;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Planner-safe Hi3D connection status: NEVER fetches or reveals the provider account balance. */
export async function plannerConnectionStatus(): Promise<{ connected: boolean; maxCredits: number }> {
  const { state: s, needsReconnect } = await loadConnectionState();
  return { connected: !needsReconnect && !!s.tokens, maxCredits: MAX_CREDITS };
}

/** Admin-only Hi3D connection status: includes provider account balance, encryption status, and storage mode. */
export async function adminConnectionStatus(): Promise<{
  connected: boolean;
  connectedAt: number | null;
  connectedBy: string | null;
  balance: number | null;
  maxCredits: number;
  encryptionMode: EncryptionMode;
  needsReconnect: boolean;
  privateStorage: "private_blob" | "postgres" | "local";
}> {
  const primary = primaryEncryptionKey();
  const { state: s, needsReconnect } = await loadConnectionState();
  const base = {
    maxCredits: MAX_CREDITS,
    encryptionMode: primary.mode,
    needsReconnect,
    privateStorage: privateStorageMode(),
  };
  if (needsReconnect || !s.tokens) {
    return { ...base, connected: false, connectedAt: null, connectedBy: null, balance: null };
  }
  const balance = await callTool("get_balance").then(readBalance);
  return {
    ...base,
    connected: true,
    connectedAt: s.connectedAt,
    connectedBy: s.connectedBy,
    balance,
  };
}

export async function disconnect(): Promise<void> {
  const { state: s } = await loadConnectionState();
  const as = await authServer().catch(() => null);
  const clientId = s.clients.at(-1)?.clientId;
  if (as?.revocation_endpoint && s.tokens?.refresh && clientId) {
    await fetch(as.revocation_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: s.tokens.refresh, token_type_hint: "refresh_token", client_id: clientId }),
    }).catch(() => {});
  }
  session = null;
  await saveConnectionState({ ...s, tokens: null, connectedAt: null, connectedBy: null });
}

/* ───────── MCP calls (with test hook for mocked verification without live Hi3D calls) ───────── */

const PROTOCOL = "2025-06-18";
let session: { id: string | null; at: number } | null = null;
let nextId = 1;

export type Hi3dToolCaller = (name: string, args: Record<string, unknown>) => Promise<unknown>;
let mockToolCaller: Hi3dToolCaller | null = null;

/** Test-only hook to mock MCP calls locally without contacting Hi3D or spending credits. */
export function setHi3dToolCallerForTests(caller: Hi3dToolCaller | null) {
  mockToolCaller = caller;
}

async function post(token: string, msg: object, sessionId: string | null) {
  const r = await fetch(HI3D_MCP_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": PROTOCOL,
      ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
    },
    body: JSON.stringify(msg),
  }).catch(() => {
    throw new Hi3dError("Could not reach the 3D generator.", "network");
  });
  if (r.status === 401) throw new Hi3dError("The 3D generator sign-in was refused. An admin must reconnect it.", "not_connected");
  return r;
}

async function openSession(token: string) {
  const id = nextId++;
  const r = await post(
    token,
    { jsonrpc: "2.0", id, method: "initialize", params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "StarSight", version: "1.0" } } },
    null,
  );
  const reply = readRpcReply(r.headers.get("content-type") ?? "", await r.text(), id);
  if (!r.ok || !reply || reply.error) throw new Hi3dError("The 3D generator did not start a session.", "network");
  const s = { id: r.headers.get("mcp-session-id"), at: Date.now() };
  await post(token, { jsonrpc: "2.0", method: "notifications/initialized" }, s.id);
  return s;
}

async function rpc(method: string, params: object, retried = false): Promise<unknown> {
  const token = await accessToken();
  if (!session || Date.now() - session.at > 10 * 60_000) session = await openSession(token);
  const s = session;
  const id = nextId++;
  const r = await post(token, { jsonrpc: "2.0", id, method, params }, s.id);
  if ((r.status === 404 || r.status === 400) && s.id && !retried) {
    session = null;
    return rpc(method, params, true);
  }
  const reply = readRpcReply(r.headers.get("content-type") ?? "", await r.text(), id);
  if (!reply) throw new Hi3dError(r.ok ? "The 3D generator sent a reply the app could not read." : `The 3D generator answered with error ${r.status}.`, r.ok ? "bad_reply" : "network");
  if (reply.error) throw new Hi3dError(reply.error.message || "The 3D generator refused the request.", "tool");
  s.at = Date.now();
  return reply.result;
}

export async function callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  if (mockToolCaller) return mockToolCaller(name, args);
  return toolOutput(await rpc("tools/call", { name, arguments: args }));
}

/* ───────── user-bound quoting, atomic quota reservation, generation, and private outputs ───────── */

/**
 * Upload reference photos and get Hi3D's live free quote, bound strictly to `userId`.
 * NEVER returns Hi3D's provider account balance; returns the user's own StarSight quota summary instead.
 */
export async function quoteModelForUser(
  userId: string,
  references: Reference[],
  prompt = "",
  metaInfo?: { itemId?: string | null; itemName?: string | null },
): Promise<{ quoteId: string; credits: number; maxCredits: number; expiresAt: number; userCredits: CreditSummary }> {
  const tokens: string[] = [];
  for (const r of references) {
    const up = await callTool("upload_input", { image_base64: r.image, mime_type: r.mime });
    const fileToken = findField(up, ["file_token", "fileToken"]);
    if (typeof fileToken !== "string") throw new Hi3dError("The 3D generator did not take the picture.", "bad_reply");
    tokens.push(fileToken);
  }
  const q = readQuote(await callTool("quote_generation", { file_tokens: tokens, ...(prompt ? { prompt } : {}), ...GENERATION }));
  const { expiresAt } = await saveQuoteRecord({
    quoteId: q.quoteId,
    userId,
    itemId: metaInfo?.itemId ?? null,
    itemName: metaInfo?.itemName ?? null,
    prompt,
    credits: q.credits,
  });
  const userCredits = await getCreditSummary(userId);
  return {
    quoteId: q.quoteId,
    credits: Math.ceil(q.credits),
    maxCredits: MAX_CREDITS,
    expiresAt,
    userCredits,
  };
}

export interface StartedGeneration {
  jobId: string;
  taskId: string;
  credits: number;
  creditState: Hi3dJobRecord["creditState"];
  userCredits: CreditSummary;
  idempotent: boolean;
}

/**
 * Reserve StarSight credits atomically BEFORE submitting to Hi3D, then settle once on accepted task,
 * release on definitive uncharged refusal, or hold reserved for admin reconciliation on ambiguous failure.
 * Concurrent submissions or retries with the same `quoteId` never call Hi3D twice or double-debit.
 */
export async function startModelForUser(userId: string, quoteId: string): Promise<StartedGeneration> {
  const reservation = await reserveCreditsForQuote({
    quoteId,
    userId,
    maxCredits: MAX_CREDITS,
  });

  if (reservation.outcome === "existing") {
    const existing = reservation.job;
    if (existing.creditState === "settled" && existing.providerTaskId) {
      return {
        jobId: existing.id,
        taskId: existing.providerTaskId,
        credits: existing.creditsQuoted,
        creditState: existing.creditState,
        userCredits: reservation.credits,
        idempotent: true,
      };
    }
    if (existing.providerStatus === "submitting") {
      throw new Hi3dError("This quote is already being submitted. Wait a moment and check your generation history.", "in_progress");
    }
    if (existing.providerStatus === "ambiguous") {
      throw new Hi3dError(
        "The previous submission did not receive a clear confirmation. Credits remain reserved pending admin reconciliation.",
        "ambiguous",
      );
    }
    throw new Hi3dError("That quote was already used. Get a new price (free) before trying again.", "tool");
  }

  const job = reservation.job;

  try {
    const out = await callTool("create_generation", { quote_id: quoteId, confirmed: true });
    const taskId = findField(out, ["task_id", "taskId"]);
    if (typeof taskId !== "string" || !TASK_ID_RE.test(taskId)) {
      await markJobAmbiguous({
        jobId: job.id,
        errorMessage: "Hi3D accepted or processed the request without returning a valid task_id.",
      });
      throw new Hi3dError(
        "The 3D generator did not return a valid task id. Your credits remain reserved until an admin reconciles the job.",
        "ambiguous",
      );
    }
    const settled = await settleJob({
      jobId: job.id,
      providerTaskId: taskId,
      actorUserId: userId,
    });
    return {
      jobId: settled.job.id,
      taskId,
      credits: settled.job.creditsQuoted,
      creditState: settled.job.creditState,
      userCredits: settled.credits,
      idempotent: false,
    };
  } catch (err) {
    if (err instanceof Hi3dError && err.code === "ambiguous") throw err;
    if (err instanceof QuotaError) throw err;

    // Definitive uncharged provider failure (explicit MCP refusal or not connected before executing)
    if (err instanceof Hi3dError && (err.code === "tool" || err.code === "not_connected" || err.code === "auth")) {
      await releaseJob({
        jobId: job.id,
        providerStatus: "rejected",
        errorMessage: err.message,
        actorUserId: userId,
        reason: `Released after uncharged provider rejection: ${err.message}`,
      });
      throw err;
    }

    // Ambiguous failure (network error, timeout, 5xx, unreadable response): keep credits reserved for admin reconciliation
    const msg = err instanceof Error ? err.message : "Unknown submission error";
    await markJobAmbiguous({ jobId: job.id, errorMessage: msg });
    throw new Hi3dError(
      "The 3D generator did not confirm whether this generation started. Your credits remain reserved until an admin reconciles the job.",
      "ambiguous",
    );
  }
}

/** Back-compat test wrapper (verifies unquoted IDs are rejected with "expired"). */
export async function startModel(quoteId: string): Promise<{ taskId: string; credits: number }> {
  const res = await startModelForUser("anonymous", quoteId);
  return { taskId: res.taskId, credits: res.credits };
}

/** Poll task state strictly for the initiating owner (or an admin). Updates persisted job status and handles explicit refunds. */
export async function taskStateForUser(user: Pick<AuthUser, "id" | "role">, taskId: string) {
  const job = await getJobByTaskId(taskId);
  if (!job) throw new Hi3dError("Generation task not found.", "not_found");
  if (job.userId !== user.id && user.role !== "admin") {
    throw new Hi3dError("You do not have access to this generation task.", "forbidden");
  }

  const state = readTask(await callTool("get_task", { task_id: taskId }));
  let creditState = job.creditState;

  if (state.state === "done" && job.providerStatus !== "done") {
    await updateJobProviderStatus(job.id, "done", null);
  } else if (state.state === "failed") {
    await updateJobProviderStatus(job.id, "failed", state.message);
    if (state.refunded && job.creditState === "settled") {
      const refunded = await refundSettledJob({
        jobId: job.id,
        actorUserId: null,
        reason: `Automatic refund: the 3D generator reported an uncharged or refunded task failure (${state.message ?? "failed"})`,
      });
      creditState = refunded.job.creditState;
    }
  } else if (state.state === "running" && job.providerStatus !== "running") {
    await updateJobProviderStatus(job.id, "running", null);
  }

  const userCredits = await getCreditSummary(job.userId);
  return { ...state, jobId: job.id, creditState, userCredits };
}

const privateModelPath = (ownerUserId: string, taskId: string) => `hi3d-models/${ownerUserId}/${taskId}.glb`;
const working = new Map<string, Promise<Uint8Array | null>>();

export type ReadyPrivateModel = { kind: "signed_url"; url: string } | { kind: "bytes"; data: Uint8Array };

/**
 * Download & shrink a finished Hi3D model strictly for its initiating owner (or admin).
 * Stored ONLY in private owner storage (NEVER in public Blob).
 * - With `PRIVATE_BLOB_READ_WRITE_TOKEN`: returns a short-lived narrowly scoped signed GET URL (works above 4.5 MB).
 * - Without it (local / Neon): returns the raw bytes directly.
 */
export async function readyModelForUser(user: Pick<AuthUser, "id" | "role">, taskId: string): Promise<ReadyPrivateModel> {
  const job = await getJobByTaskId(taskId);
  if (!job) throw new Hi3dError("Generation task not found.", "not_found");
  if (job.userId !== user.id && user.role !== "admin") {
    throw new Hi3dError("You do not have access to this model.", "forbidden");
  }

  const pathKey = privateModelPath(job.userId, taskId);
  if (hasPrivateBlob() && (await privateBlobExists(job.userId, pathKey))) {
    const { presignedUrl } = await createPrivateSignedReadUrl(job.userId, pathKey);
    return { kind: "signed_url", url: presignedUrl };
  }

  let active = working.get(pathKey);
  if (!active) {
    active = (async (): Promise<Uint8Array | null> => {
      if (!hasPrivateBlob()) {
        const kept = await readPrivateFile(job.userId, pathKey);
        if (kept) return kept;
      }
      const links = glbLinks(await callTool("get_task_outputs", { task_id: taskId }));
      if (!links.length) throw new Hi3dError("No GLB file is listed for this model yet.", "bad_reply");
      const small = await shrinkGlb(await download(links[0])).catch(() => {
        throw new Hi3dError("Shrinking the model failed.", "tool");
      });
      await savePrivateFile(job.userId, pathKey, small, "model/gltf-binary");
      return hasPrivateBlob() ? null : small;
    })();
    working.set(pathKey, active);
    active.finally(() => working.delete(pathKey)).catch(() => {});
  }
  const bytes = await active;
  if (hasPrivateBlob()) {
    const { presignedUrl } = await createPrivateSignedReadUrl(job.userId, pathKey);
    return { kind: "signed_url", url: presignedUrl };
  }
  return { kind: "bytes", data: bytes! };
}

const MAX_DOWNLOAD = 300 * 1024 * 1024;

async function download(url: string): Promise<Uint8Array> {
  if (!url.startsWith("https://")) throw new Hi3dError("The model's download link is not secure.", "bad_reply");
  const r = await fetch(url).catch(() => null);
  if (!r?.ok) throw new Hi3dError("Could not download the model.", "network");
  if (Number(r.headers.get("content-length") ?? 0) > MAX_DOWNLOAD) throw new Hi3dError("The model is too large to download.", "bad_reply");
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD) throw new Hi3dError("The model is too large to download.", "bad_reply");
  if (new TextDecoder().decode(buf.subarray(0, 4)) !== "glTF") throw new Hi3dError("The file is not a GLB model.", "bad_reply");
  return buf;
}
