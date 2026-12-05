import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { hasDb } from "../server/db";
import { blobUrl, hasBlob, readLocalFile, saveFile } from "../server/files";
import { kvGet, kvSet, kvSweep, kvTake } from "../server/kv";
import { shrinkGlb } from "../server/model-shrink";
import {
  ADMIN_KEY_MIN,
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
  mayUse,
  readBalance,
  readQuote,
  readRpcReply,
  readTask,
  toolOutput,
  type Reference,
} from "./core";

/**
 * The server side of the Hi3D connection: the sign-in (always encrypted) and calls to Hi3D's MCP
 * tools. One planner account per app, which suits a studio running its own copy. Everything that must outlive a
 * request is in Postgres and Blob when they are set up (Vercel), else in the .data folder (a laptop).
 *
 * Env:
 *   HI3D_ADMIN_KEY   turns Hi3D on; the planner types it once on the Assets page (16 characters or more)
 *   HI3D_SECRET      optional: encrypts the saved sign-in instead of the admin key, so the key can change
 *   HI3D_MAX_CREDITS highest quote the server will confirm (default 60)
 */

export const MAX_CREDITS = Number(process.env.HI3D_MAX_CREDITS) > 0 ? Number(process.env.HI3D_MAX_CREDITS) : DEFAULT_MAX_CREDITS;
export const enabled = () => (process.env.HI3D_ADMIN_KEY?.length ?? 0) >= ADMIN_KEY_MIN;
/** On Vercel, files are not kept, so the sign-in needs the database and finished models need Blob. */
export const missingStorage = () => (process.env.VERCEL ? [!hasDb() && "DATABASE_URL", !hasBlob() && "BLOB_READ_WRITE_TOKEN"].filter(Boolean).join(" and ") : "");
export const allowed = (req: Request) => mayUse(process.env.HI3D_ADMIN_KEY, req.headers.get("x-hi3d-key"));

/* ───────── saved state ───────── */

interface Client {
  clientId: string;
  redirectUri: string;
}

interface State {
  clients: Client[];
  pending: { state: string; verifier: string; redirectUri: string; at: number } | null;
  tokens: { access: string; refresh: string | null; expiresAt: number } | null;
  connectedAt: number | null;
}

const EMPTY: State = { clients: [], pending: null, tokens: null, connectedAt: null };

/**
 * The saved sign-in is always encrypted (AES-256-GCM), with HI3D_SECRET or else the admin key, so a copy of the
 * database or the .data folder alone cannot be used to spend credits. Changing the key means connecting again.
 */
const key = () => {
  const secret = process.env.HI3D_SECRET || process.env.HI3D_ADMIN_KEY;
  return secret ? createHash("sha256").update(`protodrop-hi3d:${secret}`).digest() : null;
};

const STATE_KEY = "hi3d:connection";

/** The saved state. A storage error throws (so nothing is overwritten by mistake); a value this server cannot read is empty. */
async function load(): Promise<State> {
  const raw = await kvGet(STATE_KEY);
  if (!raw) return EMPTY;
  try {
    const k = key();
    if (raw.startsWith("enc:")) {
      if (!k) return EMPTY; // encrypted with a secret this server no longer has: sign in again
      const [iv, tag, data] = raw.slice(4).split(".").map((x) => Buffer.from(x, "base64"));
      const d = createDecipheriv("aes-256-gcm", k, iv);
      d.setAuthTag(tag);
      return { ...EMPTY, ...JSON.parse(Buffer.concat([d.update(data), d.final()]).toString("utf8")) };
    }
    return { ...EMPTY, ...JSON.parse(raw) };
  } catch {
    return EMPTY;
  }
}

async function save(s: State): Promise<void> {
  const json = JSON.stringify(s);
  const k = key();
  let out = json;
  if (k) {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", k, iv);
    const data = Buffer.concat([c.update(json, "utf8"), c.final()]);
    out = `enc:${[iv, c.getAuthTag(), data].map((b) => b.toString("base64")).join(".")}`;
  }
  await kvSet(STATE_KEY, out);
}

/* ───────── sign-in ───────── */

interface AuthServer {
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
  revocation_endpoint?: string;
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

/** Start signing in: register this app with Hi3D once per address, then send the planner to Hi3D's sign-in page. */
export async function beginSignIn(redirectUri: string): Promise<string> {
  const as = await authServer();
  const s = await load();
  let client = s.clients.find((c) => c.redirectUri === redirectUri);
  if (!client) {
    const r = await fetch(as.registration_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "ProtoDrop",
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
  }
  const verifier = base64url(randomBytes(32));
  const state = base64url(randomBytes(16));
  s.pending = { state, verifier, redirectUri, at: Date.now() };
  await save(s);
  const u = new URL(as.authorization_endpoint);
  u.search = new URLSearchParams({
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: redirectUri,
    scope: HI3D_SCOPES.join(" "),
    state,
    code_challenge: base64url(createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
    resource: HI3D_MCP_URL,
  }).toString();
  return u.toString();
}

async function tokenRequest(params: Record<string, string>) {
  const as = await authServer();
  const r = await fetch(as.token_endpoint, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...params, resource: HI3D_MCP_URL }) });
  const body = (await r.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: number } | null;
  if (!r.ok || !body?.access_token) throw new Hi3dError("Hi3D did not accept the sign-in. Connect again.", "auth");
  return { access: body.access_token, refresh: body.refresh_token ?? null, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
}

/** Finish signing in with the code Hi3D sent back. The state must match the sign-in this server started. */
export async function finishSignIn(code: string, state: string): Promise<void> {
  const s = await load();
  const p = s.pending;
  if (!p || p.state !== state || Date.now() - p.at > 15 * 60_000) throw new Hi3dError("This sign-in link has expired. Press Connect again.", "auth");
  const client = s.clients.find((c) => c.redirectUri === p.redirectUri);
  if (!client) throw new Hi3dError("Press Connect again.", "auth");
  s.tokens = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: p.redirectUri, client_id: client.clientId, code_verifier: p.verifier });
  s.pending = null;
  s.connectedAt = Date.now();
  session = null;
  await save(s);
}

let refreshing: Promise<string> | null = null;

/** A valid access token, renewed with the refresh token when it is about to expire (they last an hour). */
async function accessToken(): Promise<string> {
  const s = await load();
  if (!s.tokens) throw new Hi3dError("Hi3D is not connected.", "not_connected");
  if (s.tokens.expiresAt - 60_000 > Date.now()) return s.tokens.access;
  if (!s.tokens.refresh) throw new Hi3dError("The Hi3D sign-in has expired. Connect again.", "not_connected");
  refreshing ??= (async () => {
    try {
      const latest = await load();
      const clientId = latest.clients.at(-1)?.clientId;
      if (!clientId || !latest.tokens?.refresh) throw new Hi3dError("Connect Hi3D again.", "not_connected");
      const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: latest.tokens.refresh, client_id: clientId });
      latest.tokens = { ...t, refresh: t.refresh ?? latest.tokens.refresh };
      await save(latest);
      return t.access;
    } catch (e) {
      if (e instanceof Hi3dError && e.code === "auth") {
        // on Vercel another instance may have renewed it a moment ago, which used up the old refresh token
        const latest = await load();
        if (latest.tokens && latest.tokens.access !== s.tokens?.access && latest.tokens.expiresAt - 60_000 > Date.now()) return latest.tokens.access;
        await save({ ...latest, tokens: null, connectedAt: null });
        throw new Hi3dError("The Hi3D sign-in has expired. Connect again.", "not_connected");
      }
      throw e;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export async function connection(): Promise<{ connected: boolean; connectedAt: number | null; balance: number | null }> {
  const s = await load();
  if (!s.tokens) return { connected: false, connectedAt: null, balance: null };
  const balance = await callTool("get_balance").then(readBalance); // free; also proves the sign-in still works
  return { connected: true, connectedAt: s.connectedAt, balance };
}

export async function disconnect(): Promise<void> {
  const s = await load();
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
  await save({ ...s, tokens: null, pending: null, connectedAt: null });
}

/* ───────── MCP calls ───────── */

const PROTOCOL = "2025-06-18";
let session: { id: string | null; at: number } | null = null;
let nextId = 1;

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
    throw new Hi3dError("Could not reach Hi3D.", "network");
  });
  if (r.status === 401) throw new Hi3dError("The Hi3D sign-in was refused. Connect again.", "not_connected");
  return r;
}

async function openSession(token: string) {
  const id = nextId++;
  const r = await post(token, { jsonrpc: "2.0", id, method: "initialize", params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "ProtoDrop", version: "1.0" } } }, null);
  const reply = readRpcReply(r.headers.get("content-type") ?? "", await r.text(), id);
  if (!r.ok || !reply || reply.error) throw new Hi3dError("Hi3D did not start a session.", "network");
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
    // the session ended on Hi3D's side: start a new one, once
    session = null;
    return rpc(method, params, true);
  }
  const reply = readRpcReply(r.headers.get("content-type") ?? "", await r.text(), id);
  if (!reply) throw new Hi3dError(r.ok ? "Hi3D sent a reply the app could not read." : `Hi3D answered with error ${r.status}.`, r.ok ? "bad_reply" : "network");
  if (reply.error) throw new Hi3dError(reply.error.message || "Hi3D refused the request.", "tool");
  s.at = Date.now();
  return reply.result;
}

export const callTool = async (name: string, args: Record<string, unknown> = {}) => toolOutput(await rpc("tools/call", { name, arguments: args }));

/* ───────── making a model ───────── */

/** Quotes this server got from Hi3D, so a confirm is checked against Hi3D's price and not a number the browser sends. */
const QUOTE_TTL = 30 * 60_000;
const quoteKey = (id: string) => `hi3d:quote:${id}`;

/** Upload the item's photo and get Hi3D's free quote for one model. Nothing is charged here. */
export async function quoteModel(references: Reference[], prompt = ""): Promise<{ quoteId: string; credits: number; balance: number | null }> {
  // one upload per picture, in order (front, back, left, right); Hi3D builds one model from all of them
  const tokens: string[] = [];
  for (const r of references) {
    const up = await callTool("upload_input", { image_base64: r.image, mime_type: r.mime });
    const fileToken = findField(up, ["file_token", "fileToken"]);
    if (typeof fileToken !== "string") throw new Hi3dError("Hi3D did not take the picture.", "bad_reply");
    tokens.push(fileToken);
  }
  const q = readQuote(await callTool("quote_generation", { file_tokens: tokens, ...(prompt ? { prompt } : {}), ...GENERATION }));
  const now = Date.now();
  await kvSweep("hi3d:quote:", now - QUOTE_TTL);
  await kvSet(quoteKey(q.quoteId), JSON.stringify({ credits: q.credits, at: now }));
  const balance = await callTool("get_balance").then(readBalance, () => null);
  return { ...q, balance };
}

/** Spend the credits: start the model for a quote this server gave, if it is within the cap. Each quote runs once. */
export async function startModel(quoteId: string): Promise<{ taskId: string; credits: number }> {
  // taken out before submitting, so the same quote is never submitted twice, even if Hi3D's reply is lost
  const raw = await kvTake(quoteKey(quoteId));
  const q = raw ? (JSON.parse(raw) as { credits: number; at: number }) : null;
  if (!q || Date.now() - q.at > QUOTE_TTL) throw new Hi3dError("That price has expired. Get a new one (it is free).", "tool");
  if (q.credits > MAX_CREDITS) throw new Hi3dError(`This model costs ${q.credits} credits, more than the ${MAX_CREDITS}-credit limit set for this app.`, "over_cap");
  const out = await callTool("create_generation", { quote_id: quoteId, confirmed: true });
  const taskId = findField(out, ["task_id", "taskId"]);
  if (typeof taskId !== "string" || !TASK_ID_RE.test(taskId)) throw new Hi3dError("Hi3D started the model but sent no task id. Check your Hi3D account before trying again.", "bad_reply");
  return { taskId, credits: q.credits };
}

export async function taskState(taskId: string) {
  return readTask(await callTool("get_task", { task_id: taskId }));
}

const modelPath = (taskId: string) => `hi3d-models/${taskId}.glb`;
const working = new Map<string, Promise<ReadyModel>>();

export type ReadyModel = { url: string } | { data: Uint8Array };

/**
 * The finished model, made small enough for phones: downloaded from Hi3D once, shrunk (lib/server/model-shrink.ts)
 * and kept, so asking again costs nothing. On Vercel it is kept in Blob and the browser gets its URL, since a
 * function cannot send more than 4.5 MB.
 */
export function readyModel(taskId: string): Promise<ReadyModel> {
  let job = working.get(taskId);
  if (!job) {
    job = (async (): Promise<ReadyModel> => {
      const kept = hasBlob() ? await blobUrl(modelPath(taskId)) : await readLocalFile(modelPath(taskId));
      if (kept) return typeof kept === "string" ? { url: kept } : { data: kept };
      const links = glbLinks(await callTool("get_task_outputs", { task_id: taskId }));
      if (!links.length) throw new Hi3dError("Hi3D lists no GLB file for this model yet.", "bad_reply");
      const small = await shrinkGlb(await download(links[0])).catch(() => {
        throw new Hi3dError("Shrinking the model failed.", "tool");
      });
      const url = await saveFile(modelPath(taskId), small, "model/gltf-binary");
      return url ? { url } : { data: small };
    })();
    working.set(taskId, job);
    job.finally(() => working.delete(taskId)).catch(() => {});
  }
  return job;
}

const MAX_DOWNLOAD = 300 * 1024 * 1024;

async function download(url: string): Promise<Uint8Array> {
  if (!url.startsWith("https://")) throw new Hi3dError("Hi3D's download link is not secure.", "bad_reply");
  const r = await fetch(url).catch(() => null);
  if (!r?.ok) throw new Hi3dError("Could not download the model from Hi3D.", "network");
  if (Number(r.headers.get("content-length") ?? 0) > MAX_DOWNLOAD) throw new Hi3dError("Hi3D's model is too large to download.", "bad_reply");
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD) throw new Hi3dError("Hi3D's model is too large to download.", "bad_reply");
  if (new TextDecoder().decode(buf.subarray(0, 4)) !== "glTF") throw new Hi3dError("Hi3D's file is not a GLB model.", "bad_reply");
  return buf;
}
