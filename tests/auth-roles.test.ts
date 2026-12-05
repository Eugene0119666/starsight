import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { GET as getMe } from "@/app/api/auth/me/route";
import { POST as postLogout } from "@/app/api/auth/logout/route";
import { GET as adminListUsers } from "@/app/api/admin/users/route";
import { PATCH as adminPatchUser } from "@/app/api/admin/users/[id]/route";
import { POST as adminAdjustCredits } from "@/app/api/admin/users/[id]/credits/route";
import { GET as adminHi3dStatus } from "@/app/api/admin/hi3d/status/route";
import { GET as plannerHi3dStatus } from "@/app/api/hi3d/status/route";
import { POST as hi3dConnect } from "@/app/api/hi3d/connect/route";
import { POST as hi3dDisconnect } from "@/app/api/hi3d/disconnect/route";
import { GET as hi3dCallback } from "@/app/api/hi3d/callback/route";
import { POST as hi3dQuote } from "@/app/api/hi3d/quote/route";
import { SESSION_COOKIE_NAME, createSession } from "@/lib/auth/session";
import { UserAccessError, upsertGoogleUser } from "@/lib/auth/users";
import { getCreditSummary } from "@/lib/credits/server";
import { beginSignIn, finishSignIn, loadConnectionState, resetHi3dRuntimeForTests, setHi3dToolCallerForTests } from "@/lib/hi3d/server";
import { kvSet, kvTake } from "@/lib/server/kv";
import { resetLocalStateForTests } from "@/lib/server/local-state";

function reqWithSession(url: string, cookieValue: string | null, init?: { method?: string; headers?: HeadersInit; body?: BodyInit }): NextRequest {
  const headers = new Headers(init?.headers);
  if (cookieValue) headers.set("cookie", `${SESSION_COOKIE_NAME}=${cookieValue}`);
  return new NextRequest(url, { method: init?.method, body: init?.body, headers });
}

describe("auth, bootstrap admin, roles, suspension, and admin-only Hi3D OAuth", () => {
  const envBackup = { ...process.env };

  beforeEach(async () => {
    await resetLocalStateForTests();
    await kvTake("hi3d:connection");
    resetHi3dRuntimeForTests();
    delete process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL;
    delete process.env.PROTODROP_BOOTSTRAP_ADMIN_GOOGLE_SUB;
    delete process.env.HI3D_ADMIN_KEY;
    process.env.HI3D_SECRET = "test-hi3d-secret-0123456789abcdef";
    process.env.SESSION_SECRET = "test-session-secret-0123456789abcdef";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetHi3dRuntimeForTests();
    process.env = { ...envBackup };
  });

  it("rejects unverified Google emails and assigns new accounts planner role with zero credits", async () => {
    await expect(
      upsertGoogleUser({ sub: "g-unverified", email: "bad@example.com", emailVerified: false, name: "Unverified" }),
    ).rejects.toThrow(UserAccessError);

    const { user, created } = await upsertGoogleUser({
      sub: "g-planner-1",
      email: "Planner1@Example.com",
      emailVerified: true,
      name: "Planner One",
    });
    expect(created).toBe(true);
    expect(user.role).toBe("planner");
    expect(user.status).toBe("active");
    expect(user.email).toBe("planner1@example.com");

    const credits = await getCreditSummary(user.id);
    expect(credits).toMatchObject({ allowance: 0, reserved: 0, used: 0, available: 0 });
  });

  it("bootstraps the initial admin strictly from server-only config and does not re-escalate once another admin exists", async () => {
    process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL = "ops-admin@example.com";

    const first = await upsertGoogleUser({
      sub: "g-admin-1",
      email: "OPS-ADMIN@example.com",
      emailVerified: true,
      name: "Ops Admin",
    });
    expect(first.user.role).toBe("admin");
    expect(first.bootstrappedAdmin).toBe(true);

    // Promote a second admin, then demote the original bootstrap admin
    const second = await upsertGoogleUser({
      sub: "g-admin-2",
      email: "second@example.com",
      emailVerified: true,
      name: "Second User",
    });
    const admin1Session = await createSession(first.user.id);
    const promoteRes = await adminPatchUser(
      reqWithSession(`http://localhost/api/admin/users/${second.user.id}`, admin1Session.cookieValue, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: "admin" }),
      }),
      { params: Promise.resolve({ id: second.user.id }) },
    );
    expect(promoteRes.status).toBe(200);

    const admin2Session = await createSession(second.user.id);
    const demoteRes = await adminPatchUser(
      reqWithSession(`http://localhost/api/admin/users/${first.user.id}`, admin2Session.cookieValue, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: "planner" }),
      }),
      { params: Promise.resolve({ id: first.user.id }) },
    );
    expect(demoteRes.status).toBe(200);

    // Signing in again as the original bootstrap email must NOT re-escalate since another active admin exists
    const relogin = await upsertGoogleUser({
      sub: "g-admin-1",
      email: "ops-admin@example.com",
      emailVerified: true,
      name: "Ops Admin",
    });
    expect(relogin.user.role).toBe("planner");
  });

  it("enforces sessions, sign-out revocation, suspension revocation, last-admin protection, and role checks on routes", async () => {
    process.env.PROTODROP_BOOTSTRAP_ADMIN_GOOGLE_SUB = "g-root-admin";
    const { user: admin } = await upsertGoogleUser({ sub: "g-root-admin", email: "admin@example.com", emailVerified: true, name: "Admin" });
    const { user: planner } = await upsertGoogleUser({ sub: "g-planner-2", email: "planner@example.com", emailVerified: true, name: "Planner" });

    const adminSess = await createSession(admin.id);
    const plannerSess = await createSession(planner.id);

    // Unauthenticated rejected
    expect((await getMe(reqWithSession("http://localhost/api/auth/me", null))).status).toBe(401);
    expect((await adminListUsers(reqWithSession("http://localhost/api/admin/users", null))).status).toBe(401);

    // Planner blocked from ALL admin routes & Hi3D admin actions
    expect((await adminListUsers(reqWithSession("http://localhost/api/admin/users", plannerSess.cookieValue))).status).toBe(403);
    expect((await adminHi3dStatus(reqWithSession("http://localhost/api/admin/hi3d/status", plannerSess.cookieValue))).status).toBe(403);
    expect((await hi3dConnect(reqWithSession("http://localhost/api/hi3d/connect", plannerSess.cookieValue, { method: "POST" }))).status).toBe(403);
    expect((await hi3dDisconnect(reqWithSession("http://localhost/api/hi3d/disconnect", plannerSess.cookieValue, { method: "POST" }))).status).toBe(403);
    expect(
      (
        await adminAdjustCredits(
          reqWithSession(`http://localhost/api/admin/users/${planner.id}/credits`, plannerSess.cookieValue, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ delta: 500, reason: "self grant attempt" }),
          }),
          { params: Promise.resolve({ id: planner.id }) },
        )
      ).status,
    ).toBe(403);

    // Last-admin protection prevents demoting or suspending the sole active admin
    const demoteSole = await adminPatchUser(
      reqWithSession(`http://localhost/api/admin/users/${admin.id}`, adminSess.cookieValue, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: "planner" }),
      }),
      { params: Promise.resolve({ id: admin.id }) },
    );
    expect(demoteSole.status).toBe(409);

    const suspendSole = await adminPatchUser(
      reqWithSession(`http://localhost/api/admin/users/${admin.id}`, adminSess.cookieValue, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "suspended" }),
      }),
      { params: Promise.resolve({ id: admin.id }) },
    );
    expect(suspendSole.status).toBe(409);

    // Suspending planner immediately revokes active session on next request
    expect((await getMe(reqWithSession("http://localhost/api/auth/me", plannerSess.cookieValue))).status).toBe(200);
    const suspendPlanner = await adminPatchUser(
      reqWithSession(`http://localhost/api/admin/users/${planner.id}`, adminSess.cookieValue, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "suspended" }),
      }),
      { params: Promise.resolve({ id: planner.id }) },
    );
    expect(suspendPlanner.status).toBe(200);
    const afterSuspend = await getMe(reqWithSession("http://localhost/api/auth/me", plannerSess.cookieValue));
    expect(afterSuspend.status).toBe(403);
    expect(await afterSuspend.json()).toMatchObject({ error: "suspended" });

    // Sign-out immediately revokes admin's session
    const logoutRes = await postLogout(reqWithSession("http://localhost/api/auth/logout", adminSess.cookieValue, { method: "POST" }));
    expect(logoutRes.status).toBe(200);
    expect((await getMe(reqWithSession("http://localhost/api/auth/me", adminSess.cookieValue))).status).toBe(401);
  });

  it("exposes Hi3D provider balance to admin only, never to planners", async () => {
    process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL = "admin@example.com";
    const { user: admin } = await upsertGoogleUser({ sub: "g-adm-bal", email: "admin@example.com", emailVerified: true, name: "Admin" });
    const { user: planner } = await upsertGoogleUser({ sub: "g-pln-bal", email: "planner@example.com", emailVerified: true, name: "Planner" });
    const adminSess = await createSession(admin.id);
    const plannerSess = await createSession(planner.id);

    // Seed an encrypted connected Hi3D state
    const k = createHash("sha256").update(`protodrop-hi3d:${process.env.HI3D_SECRET}`).digest();
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", k, iv);
    const payload = JSON.stringify({
      clients: [{ clientId: "cid", redirectUri: "http://localhost/api/hi3d/callback" }],
      tokens: { access: "tok_access", refresh: "tok_refresh", expiresAt: Date.now() + 3600_000 },
      connectedAt: Date.now(),
      connectedBy: admin.id,
    });
    const data = Buffer.concat([c.update(payload, "utf8"), c.final()]);
    const enc = `enc:${[iv, c.getAuthTag(), data].map((b) => b.toString("base64")).join(".")}`;
    await kvSet("hi3d:connection", enc);

    setHi3dToolCallerForTests(async (name) => {
      if (name === "get_balance") return { available_points: 9999 };
      if (name === "upload_input") return { file_token: "ft_1" };
      if (name === "quote_generation") return { quote_id: "qt_balance_hide", available_points: 9999, quote: { estimated_points: 35 } };
      throw new Error(`unexpected tool ${name}`);
    });

    const adminRes = await adminHi3dStatus(reqWithSession("http://localhost/api/admin/hi3d/status", adminSess.cookieValue));
    expect(adminRes.status).toBe(200);
    const adminBody = (await adminRes.json()) as { connected: boolean; balance: number | null };
    expect(adminBody.connected).toBe(true);
    expect(adminBody.balance).toBe(9999);

    const plannerRes = await plannerHi3dStatus(reqWithSession("http://localhost/api/hi3d/status", plannerSess.cookieValue));
    expect(plannerRes.status).toBe(200);
    const plannerBody = (await plannerRes.json()) as Record<string, unknown>;
    expect(plannerBody.connected).toBe(true);
    expect("balance" in plannerBody).toBe(false);
    expect(JSON.stringify(plannerBody)).not.toContain("9999");

    const quoteRes = await hi3dQuote(
      reqWithSession("http://localhost/api/hi3d/quote", plannerSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ references: [{ image: "QUJD", mime: "image/jpeg" }], prompt: "arch" }),
      }),
    );
    expect(quoteRes.status).toBe(200);
    const quoteBody = (await quoteRes.json()) as Record<string, unknown>;
    expect(quoteBody.credits).toBe(35);
    expect("balance" in quoteBody).toBe(false);
    expect(JSON.stringify(quoteBody)).not.toContain("9999");
  });

  it("binds Hi3D OAuth state to initiating admin, consumes it once, and preserves legacy encrypted connection compatibility", async () => {
    process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL = "admin1@example.com";
    const { user: admin1 } = await upsertGoogleUser({ sub: "g-a1", email: "admin1@example.com", emailVerified: true, name: "Admin 1" });
    const { user: admin2 } = await upsertGoogleUser({ sub: "g-a2", email: "admin2@example.com", emailVerified: true, name: "Admin 2" });
    const { user: planner } = await upsertGoogleUser({ sub: "g-p1", email: "planner@example.com", emailVerified: true, name: "Planner" });

    const a1Sess = await createSession(admin1.id);
    await adminPatchUser(
      reqWithSession(`http://localhost/api/admin/users/${admin2.id}`, a1Sess.cookieValue, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: "admin" }),
      }),
      { params: Promise.resolve({ id: admin2.id }) },
    );
    const pSess = await createSession(planner.id);

    // Mock Hi3D OAuth metadata + registration + token endpoints locally (no live network)
    let registeredClientName: string | null = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/.well-known/oauth-authorization-server")) {
        return new Response(
          JSON.stringify({
            authorization_endpoint: "https://agent.hi3d.ai/oauth/authorize",
            token_endpoint: "https://agent.hi3d.ai/oauth/token",
            registration_endpoint: "https://agent.hi3d.ai/oauth/register",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/oauth/register")) {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { client_name?: string };
        registeredClientName = parsed.client_name ?? null;
        return new Response(JSON.stringify({ client_id: "hi3d-test-client" }), { status: 200 });
      }
      if (url.includes("/oauth/token")) {
        return new Response(JSON.stringify({ access_token: "acc_1", refresh_token: "ref_1", expires_in: 3600 }), { status: 200 });
      }
      throw new Error(`Unexpected fetch ${url}`);
    });

    // Planner hitting callback is redirected away (forbidden)
    const plannerCb = await hi3dCallback(
      reqWithSession("http://localhost/api/hi3d/callback?code=c1&state=s1", pSess.cookieValue),
    );
    expect(plannerCb.status).toBe(307);
    expect(plannerCb.headers.get("location")).toContain("admin_required");

    // Admin 1 begins sign-in; new Hi3D OAuth client registers as "StarSight"; Admin 2 cannot complete Admin 1's state
    const { state: sForWrongAdmin } = await beginSignIn("http://localhost/api/hi3d/callback", admin1.id);
    expect(registeredClientName).toBe("StarSight");
    await expect(finishSignIn("code_1", sForWrongAdmin, admin2.id)).rejects.toThrow("different admin");
    // Replaying the same state even as Admin 1 fails because it was already consumed once
    await expect(finishSignIn("code_1", sForWrongAdmin, admin1.id)).rejects.toThrow("expired or was already used");

    // Initiating admin succeeds once; replay fails
    const { state: sGood } = await beginSignIn("http://localhost/api/hi3d/callback", admin1.id);
    await finishSignIn("code_2", sGood, admin1.id);
    await expect(finishSignIn("code_2", sGood, admin1.id)).rejects.toThrow("expired or was already used");

    // Legacy encrypted connection data encrypted with old HI3D_ADMIN_KEY remains safely decryptable and migrates to HI3D_SECRET
    const legacyKeyStr = "legacy-admin-key-0123456789abcdef";
    process.env.HI3D_ADMIN_KEY = legacyKeyStr;
    const legacyKey = createHash("sha256").update(`protodrop-hi3d:${legacyKeyStr}`).digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", legacyKey, iv);
    const legacyJson = JSON.stringify({
      clients: [{ clientId: "legacy-cid", redirectUri: "http://localhost/api/hi3d/callback" }],
      tokens: { access: "legacy_access", refresh: "legacy_refresh", expiresAt: Date.now() + 3600_000 },
      connectedAt: 1234567890,
    });
    const legacyData = Buffer.concat([cipher.update(legacyJson, "utf8"), cipher.final()]);
    const encryptedLegacy = `enc:${[iv, cipher.getAuthTag(), legacyData].map((b) => b.toString("base64")).join(".")}`;
    await kvSet("hi3d:connection", encryptedLegacy);

    const migrated = await loadConnectionState();
    expect(migrated.needsReconnect).toBe(false);
    expect(migrated.state.tokens?.access).toBe("legacy_access");

    // Removing HI3D_ADMIN_KEY now STILL works because loadConnectionState transparently re-encrypted under HI3D_SECRET!
    delete process.env.HI3D_ADMIN_KEY;
    const afterRemovingLegacyKey = await loadConnectionState();
    expect(afterRemovingLegacyKey.needsReconnect).toBe(false);
    expect(afterRemovingLegacyKey.state.tokens?.access).toBe("legacy_access");

    // Rotating HI3D_SECRET without keeping old key flags needsReconnect cleanly
    process.env.HI3D_SECRET = "completely-different-secret-99999999";
    const rotated = await loadConnectionState();
    expect(rotated.needsReconnect).toBe(true);
    expect(rotated.state.tokens).toBeNull();
  });

  it("redirects unauthenticated workspace and admin page requests in proxy while preserving guest /e/[slug] and /login", async () => {
    const anonHome = await proxy(new NextRequest("http://localhost/events"));
    expect(anonHome.status).toBe(307);
    expect(anonHome.headers.get("location")).toBe("http://localhost/login?next=%2Fevents");

    const anonAdmin = await proxy(new NextRequest("http://localhost/admin/users"));
    expect(anonAdmin.status).toBe(307);
    expect(anonAdmin.headers.get("location")).toBe("http://localhost/login?next=%2Fadmin%2Fusers");

    const guestProposal = await proxy(new NextRequest("http://localhost/e/aisyah-daniel"));
    expect(guestProposal.status).toBe(200);

    const loginPage = await proxy(new NextRequest("http://localhost/login"));
    expect(loginPage.status).toBe(200);

    for (const path of ["/privacy", "/terms"]) {
      const legal = await proxy(new NextRequest(`http://localhost${path}`));
      expect(legal.status).toBe(200);
    }

    const { user } = await upsertGoogleUser({ sub: "g-proxy", email: "proxy@example.com", emailVerified: true, name: "Proxy" });
    const sess = await createSession(user.id);
    const authedEvents = await proxy(reqWithSession("http://localhost/events", sess.cookieValue));
    expect(authedEvents.status).toBe(200);
  });
});
