export const PLANS = [
  { id: "free", name: "Free", price: 0, credits: 100, period: "once" },
  { id: "pro", name: "Pro", price: 59, credits: 1000, period: "month" },
  { id: "max", name: "Max", price: 159, credits: 4000, period: "month" },
  { id: "ultra", name: "Ultra", price: 399, credits: 10000, period: "month" },
] as const;
export const CREDIT_PACKS = [
  { id: "small", credits: 45, price: 2.99 },
  { id: "medium", credits: 225, price: 13.9 },
  { id: "large", credits: 450, price: 24.9 },
] as const;
export const MODEL_CREDITS = 45;

export type PlanId = (typeof PLANS)[number]["id"];
export const PLAN_IDS: readonly PlanId[] = PLANS.map((p) => p.id);
export const isPlanId = (v: unknown): v is PlanId => typeof v === "string" && (PLAN_IDS as readonly string[]).includes(v);
export const planOf = (id: string | null | undefined) => PLANS.find((p) => p.id === id) ?? PLANS[0];
/** Credits a new planner gets once at sign-up: the Free plan's (Eugene, 6 Dec 2026). */
export const SIGNUP_CREDITS = PLANS[0].credits;
