import type { Metadata } from "next";
import Link from "next/link";
import { Check, CreditCard } from "lucide-react";
import { requirePageUser } from "@/lib/auth/guards";
import { getUserPlan } from "@/lib/auth/users";
import { PLANS, CREDIT_PACKS, MODEL_CREDITS, SIGNUP_CREDITS, planOf, ringgit } from "@/lib/billing";
import { CheckoutButton } from "@/components/CheckoutButton";

export const metadata: Metadata = { title: "Plans & credits" };

/**
 * Plans and credit packs. New planners start on Free with its one-time credits; an admin changes a planner's plan
 * (Users & credits) and adds the plan's credits. Upgrade and Buy open an order summary (Eugene, 6 Dec 2026); card
 * payment is not connected yet, so its pay button stays off and says nothing is charged.
 */
export default async function BillingPage() {
  const { user } = await requirePageUser("/billing");
  const current = planOf(await getUserPlan(user.id));
  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <div className="mb-8">
        <p className="text-sm font-semibold uppercase tracking-widest text-sage">Plans & credits</p>
        <h1 className="mt-2 text-3xl font-bold">Your plan: {current.name}</h1>
        <p className="mt-2 text-muted">
          Planning events, layouts, quotes and client links is free on every plan. Credits are only for 3D models made from photos: each uses {MODEL_CREDITS} credits.
          New accounts start on Free with {SIGNUP_CREDITS} credits.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {PLANS.map((plan) => {
          const mine = plan.id === current.id;
          return (
            <section key={plan.id} className={`rounded-2xl border bg-panel p-5 ${mine ? "border-forest" : "border-line"}`}>
              <h2 className="text-lg font-semibold">{plan.name}</h2>
              <p className="mt-3 text-3xl font-bold">
                {plan.price ? ringgit(plan.price) : "Free"}
                <span className="text-sm font-normal text-muted">{plan.price ? "/month" : ""}</span>
              </p>
              <p className="mt-4 text-sm">{plan.credits.toLocaleString("en-MY")} credits {plan.period === "once" ? "when you sign up" : "every month"}</p>
              <p className="mt-1 text-sm text-muted">About {Math.floor(plan.credits / MODEL_CREDITS)} models from photos</p>
              {mine ? (
                <p className="mt-6 flex items-center justify-center gap-1.5 rounded-xl bg-sage-tint px-4 py-2.5 text-sm font-semibold text-forest">
                  <Check className="h-4 w-4" /> Current plan
                </p>
              ) : (
                <div className="mt-6">
                  <CheckoutButton
                    primary={plan.price > current.price}
                    label={`${plan.price > current.price ? "Upgrade" : "Switch"} to ${plan.name}`}
                    title={`${plan.price > current.price ? "Upgrade" : "Switch"} to ${plan.name}`}
                    rows={[
                      { label: "Plan", value: plan.name },
                      { label: "Credits", value: `${plan.credits.toLocaleString("en-MY")} ${plan.period === "once" ? "once" : "every month"}` },
                      { label: "Billing", value: plan.price ? "Monthly, cancel any time" : "No charge" },
                    ]}
                    total={plan.price ? `${ringgit(plan.price)}/month` : "RM 0"}
                  />
                </div>
              )}
            </section>
          );
        })}
      </div>
      <section className="mt-10 rounded-2xl border border-line bg-panel p-6">
        <div className="flex items-center gap-3">
          <CreditCard className="h-5 w-5 text-sage" />
          <div>
            <h2 className="text-xl font-semibold">Extra credits</h2>
            <p className="mt-1 text-sm text-muted">One-time packs on top of your plan.</p>
          </div>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {CREDIT_PACKS.map((pack) => (
            <div key={pack.id} className="rounded-xl border border-line bg-card p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-semibold">{pack.credits} credits</p>
                  <p className="text-sm text-muted">{Math.floor(pack.credits / MODEL_CREDITS)} {Math.floor(pack.credits / MODEL_CREDITS) === 1 ? "model" : "models"} from photos</p>
                </div>
                <span className="font-semibold">{ringgit(pack.price)}</span>
              </div>
              <div className="mt-3">
                <CheckoutButton
                  label="Buy"
                  title={`Buy ${pack.credits} credits`}
                  rows={[
                    { label: "Credits", value: `${pack.credits} (one time)` },
                    { label: "Makes", value: `About ${Math.floor(pack.credits / MODEL_CREDITS)} ${Math.floor(pack.credits / MODEL_CREDITS) === 1 ? "model" : "models"} from photos` },
                  ]}
                  total={ringgit(pack.price)}
                />
              </div>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-muted">
          See what you have used on <Link href="/credits" className="font-semibold text-forest underline">Credits</Link>.
        </p>
      </section>
    </main>
  );
}
