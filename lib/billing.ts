/**
 * Prices in RM (Eugene, 6 Dec 2026). Converted from the earlier US$ list (59 / 159 / 399 a month; packs 2.99 / 13.90 /
 * 24.90) at US$1 = RM 4.188 (ECB reference, 4 Dec 2026) and rounded to a price ending in 9 or .90.
 */
export const PLANS = [
  { id: "free", name: "Free", price: 0, credits: 100, period: "once" },
  { id: "pro", name: "Pro", price: 249, credits: 1000, period: "month" },
  { id: "max", name: "Max", price: 669, credits: 4000, period: "month" },
  { id: "ultra", name: "Ultra", price: 1669, credits: 10000, period: "month" },
] as const;
export const CREDIT_PACKS = [
  { id: "small", credits: 45, price: 12.9 },
  { id: "medium", credits: 225, price: 57.9 },
  { id: "large", credits: 450, price: 103.9 },
] as const;
/** "RM 1,669" or "RM 12.90". */
export const ringgit = (n: number) =>
  `RM ${n.toLocaleString("en-MY", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const MODEL_CREDITS = 45;

export type PlanId = (typeof PLANS)[number]["id"];
export const PLAN_IDS: readonly PlanId[] = PLANS.map((p) => p.id);
export const isPlanId = (v: unknown): v is PlanId => typeof v === "string" && (PLAN_IDS as readonly string[]).includes(v);
export const planOf = (id: string | null | undefined) => PLANS.find((p) => p.id === id) ?? PLANS[0];
/** Credits a new planner gets once at sign-up: the Free plan's (Eugene, 6 Dec 2026). */
export const SIGNUP_CREDITS = PLANS[0].credits;
