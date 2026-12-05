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

