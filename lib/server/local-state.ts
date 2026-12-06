import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CreditLedgerEntry, Hi3dJobRecord, UserRole, UserStatus } from "../auth/types";
import type { Asset } from "../assets";
import type { PlanId } from "../billing";
import type { Item, WeddingEvent } from "../types";
import { DATA_DIR } from "./kv";

/**
 * Local fallback persistence when DATABASE_URL is not set (laptop demo and Vitest).
 * All mutations run through an atomic mutex queue (`withLocalState`) and flush safely to `<DATA_DIR>/state.json`
 * so concurrent requests/tests see the exact same atomicity guarantees as Postgres transactions.
 */

export interface StoredUser {
  id: string;
  googleSub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  avatarUrl: string | null;
  role: UserRole;
  status: UserStatus;
  workspaceSeeded: boolean;
  /** Planner's business name, asked once after first sign-in (null until set). */
  studioName?: string | null;
  /** Plan set by an admin (missing = free). */
  plan?: PlanId;
  createdAt: number;
  updatedAt: number;
  lastLoginAt: number;
}

export interface StoredSession {
  id: string;
  userId: string;
  tokenHash: string;
  createdAt: number;
  expiresAt: number;
  lastSeenAt: number;
  revokedAt: number | null;
}

export interface StoredAsset extends Asset {
  ownerUserId: string;
  storageKey: string;
  updatedAt: number;
}

export interface StoredCreditAccount {
  userId: string;
  allowance: number;
  reserved: number;
  used: number;
  updatedAt: number;
}

export interface StoredQuote {
  quoteId: string;
  userId: string;
  itemId: string | null;
  itemName: string | null;
  prompt: string;
  credits: number;
  createdAt: number;
  expiresAt: number;
  consumedAt: number | null;
}

export interface LocalState {
  users: Record<string, StoredUser>;
  sessions: Record<string, StoredSession>;
  events: Record<string, Record<string, WeddingEvent>>;
  items: Record<string, Record<string, Item>>;
  assets: Record<string, Record<string, StoredAsset>>;
  creditAccounts: Record<string, StoredCreditAccount>;
  quotes: Record<string, StoredQuote>;
  jobs: Record<string, Hi3dJobRecord>;
  ledger: CreditLedgerEntry[];
}

function emptyState(): LocalState {
  return {
    users: {},
    sessions: {},
    events: {},
    items: {},
    assets: {},
    creditAccounts: {},
    quotes: {},
    jobs: {},
    ledger: [],
  };
}

const g = globalThis as typeof globalThis & {
  __protodropLocalState?: { file: string; data: LocalState | null; chain: Promise<unknown> };
};

function holder() {
  const dir = process.env.HI3D_DATA_DIR || process.env.DATA_DIR || DATA_DIR;
  const file = path.join(dir, "state.json");
  if (!g.__protodropLocalState || g.__protodropLocalState.file !== file) {
    g.__protodropLocalState = { file, data: null, chain: Promise.resolve() };
  }
  return g.__protodropLocalState;
}

async function loadFromDisk(file: string): Promise<LocalState> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as Partial<LocalState>;
    return { ...emptyState(), ...parsed };
  } catch {
    return emptyState();
  }
}

async function saveToDisk(file: string, data: LocalState): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
  await rename(tmp, file);
}

/** Run an atomic read-modify-write against the local state store. */
export function withLocalState<T>(fn: (state: LocalState) => T | Promise<T>, persist = true): Promise<T> {
  const h = holder();
  const run = h.chain.then(
    async () => {
      if (!h.data) h.data = await loadFromDisk(h.file);
      const snapshot = persist ? structuredClone(h.data) : null;
      try {
        const result = await fn(h.data);
        if (persist) await saveToDisk(h.file, h.data);
        return result;
      } catch (err) {
        if (snapshot) h.data = snapshot;
        throw err;
      }
    },
    async () => {
      if (!h.data) h.data = await loadFromDisk(h.file);
      const snapshot = persist ? structuredClone(h.data) : null;
      try {
        const result = await fn(h.data);
        if (persist) await saveToDisk(h.file, h.data);
        return result;
      } catch (err) {
        if (snapshot) h.data = snapshot;
        throw err;
      }
    },
  );
  h.chain = run.catch(() => {});
  return run;
}

export function readLocalState<T>(fn: (state: LocalState) => T | Promise<T>): Promise<T> {
  return withLocalState(fn, false);
}

export async function resetLocalStateForTests(): Promise<void> {
  await withLocalState((s) => {
    Object.assign(s, emptyState());
  }, true);
}
