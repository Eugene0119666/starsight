import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PUT as adminSetPlan } from "@/app/api/admin/users/[id]/plan/route";
import { GET as adminListUsers } from "@/app/api/admin/users/route";
import { SESSION_COOKIE_NAME, createSession } from "@/lib/auth/session";
import { UserAccessError, getUserPlan, setUserPlan, upsertGoogleUser } from "@/lib/auth/users";
import { getCreditSummary, grantSignupCredits } from "@/lib/credits/server";
import { CREDIT_PACKS, PLANS, SIGNUP_CREDITS, planOf, ringgit } from "@/lib/billing";
import { readLocalState, resetLocalStateForTests } from "@/lib/server/local-state";

const put = (id: string, cookie: string, body: unknown) =>
  adminSetPlan(
    new NextRequest(`http://localhost/api/admin/users/${id}/plan`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: `${SESSION_COOKIE_NAME}=${cookie}`, origin: "http://localhost" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );

describe("plans: Free at sign-up, admin changes the plan", () => {
  const envBackup = { ...process.env };
  beforeEach(async () => {
    await resetLocalStateForTests();
    process.env.SESSION_SECRET = "test-session-secret-0123456789abcdef";
    process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL = "boss@example.com";
  });
  afterEach(() => {
    process.env = { ...envBackup };
  });

  it("gives a new planner the Free plan's credits once, recorded with no admin as actor", async () => {
    const { user } = await upsertGoogleUser({ sub: "g-new", email: "new@example.com", emailVerified: true, name: "New" });
    expect(SIGNUP_CREDITS).toBe(100);
    expect(await grantSignupCredits(user.id)).toBe(true);
    expect(await grantSignupCredits(user.id)).toBe(false);
    expect((await getCreditSummary(user.id)).available).toBe(100);
    const ledger = await readLocalState((s) => s.ledger.filter((e) => e.userId === user.id));
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ actorUserId: null, eventType: "grant", deltaAllowance: 100, idempotencyKey: `signup:${user.id}` });
    expect(await getUserPlan(user.id)).toBe("free");
  });

  it("sets a plan and refuses unknown plans and users", async () => {
    const { user } = await upsertGoogleUser({ sub: "g-p", email: "p@example.com", emailVerified: true, name: "P" });
    expect(await setUserPlan({ targetUserId: user.id, plan: "pro" })).toBe("pro");
    expect(await getUserPlan(user.id)).toBe("pro");
    await expect(setUserPlan({ targetUserId: user.id, plan: "gold" })).rejects.toThrow(UserAccessError);
    await expect(setUserPlan({ targetUserId: "u_missing", plan: "max" })).rejects.toThrow(UserAccessError);
  });

  it("lets only an admin change a plan, and adds the plan's credits when asked", async () => {
    const { user: admin } = await upsertGoogleUser({ sub: "g-boss", email: "boss@example.com", emailVerified: true, name: "Boss" });
    expect(admin.role).toBe("admin");
    const { user: planner } = await upsertGoogleUser({ sub: "g-pl", email: "pl@example.com", emailVerified: true, name: "Pl" });
    const adminSess = await createSession(admin.id);
    const plannerSess = await createSession(planner.id);

    expect((await put(planner.id, plannerSess.cookieValue, { plan: "ultra", addCredits: true })).status).toBe(403);

    const bad = await put(planner.id, adminSess.cookieValue, { plan: "gold" });
    expect(bad.status).toBe(400);

    const res = await put(planner.id, adminSess.cookieValue, { plan: "pro", addCredits: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, plan: "pro", credits: { available: planOf("pro").credits } });

    const noCredits = await put(planner.id, adminSess.cookieValue, { plan: "max", addCredits: false });
    expect((await noCredits.json()).credits).toBeNull();
    expect((await getCreditSummary(planner.id)).available).toBe(1000);

    const list = await adminListUsers(new NextRequest("http://localhost/api/admin/users", { headers: { cookie: `${SESSION_COOKIE_NAME}=${adminSess.cookieValue}` } }));
    const users = (await list.json()).users as { id: string; plan: string }[];
    expect(users.find((u) => u.id === planner.id)?.plan).toBe("max");
    expect(users.find((u) => u.id === admin.id)?.plan).toBe("free");
  });
});

describe("prices in RM", () => {
  it("formats whole and sen prices", () => {
    expect(ringgit(1669)).toBe("RM 1,669");
    expect(ringgit(12.9)).toBe("RM 12.90");
    expect(PLANS.map((p) => p.price)).toEqual([0, 249, 669, 1669]);
    expect(CREDIT_PACKS.map((p) => ringgit(p.price))).toEqual(["RM 12.90", "RM 57.90", "RM 103.90"]);
  });
});
