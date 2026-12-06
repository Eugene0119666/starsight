import type { PlanId } from "../billing";
export type UserRole = "planner" | "admin";
export type UserStatus = "active" | "suspended";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: UserRole;
  status: UserStatus;
  createdAt: number;
  lastLoginAt: number;
}

export interface CreditSummary {
  allowance: number;
  reserved: number;
  used: number;
  available: number;
  updatedAt: number;
}

export type JobCreditState = "reserved" | "settled" | "released";
export type JobProviderStatus = "submitting" | "running" | "done" | "failed" | "rejected" | "ambiguous";

export interface Hi3dJobRecord {
  id: string;
  userId: string;
  userEmail?: string;
  userName?: string;
  quoteId: string;
  itemId: string | null;
  itemName: string | null;
  prompt: string;
  creditsQuoted: number;
  creditsReserved: number;
  creditsSettled: number;
  creditState: JobCreditState;
  providerStatus: JobProviderStatus;
  providerTaskId: string | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export type CreditLedgerEventType =
  | "grant"
  | "reduce"
  | "reserve"
  | "settle"
  | "release"
  | "ambiguous_hold"
  | "reconcile_settle"
  | "reconcile_release"
  | "refund";

export interface CreditLedgerEntry {
  id: string;
  userId: string;
  userEmail?: string;
  actorUserId: string | null;
  actorEmail?: string | null;
  jobId: string | null;
  eventType: CreditLedgerEventType;
  deltaAllowance: number;
  deltaReserved: number;
  deltaUsed: number;
  allowanceAfter: number;
  reservedAfter: number;
  usedAfter: number;
  availableAfter: number;
  reason: string;
  idempotencyKey: string;
  createdAt: number;
}

export interface AdminUserSummary extends AuthUser {
  /** Plan set by an admin; new sign-ups start on free. */
  plan: PlanId;
  credits: CreditSummary;
  jobCount: number;
  ambiguousJobCount: number;
}
