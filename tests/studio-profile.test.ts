import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as getMe, PATCH as patchMe } from "@/app/api/auth/me/route";
import { GET as getShareRoute } from "@/app/api/share/[slug]/route";
import { cleanStudioName, getStudioName } from "@/lib/auth/profile";
import { SESSION_COOKIE_NAME, createSession } from "@/lib/auth/session";
import { upsertGoogleUser } from "@/lib/auth/users";
import { seedDB } from "@/lib/seed";
import { putShareForUser, resetShareMemForTests } from "@/lib/share-server";
import { resetLocalStateForTests } from "@/lib/server/local-state";

const BASE = "http://localhost";

function req(path: string, cookie: string | null, init?: { method?: string; body?: string }) {
  const headers = new Headers({ origin: BASE, "content-type": "application/json" });
  if (cookie) headers.set("cookie", `${SESSION_COOKIE_NAME}=${cookie}`);
  return new NextRequest(`${BASE}${path}`, { method: init?.method, body: init?.body, headers });
}

describe("studio name asked at first sign-in", () => {
  beforeEach(async () => {
    process.env.SESSION_SECRET = "test-session-secret-0123456789abcdef";
    delete process.env.DATABASE_URL;
    await resetLocalStateForTests();
    resetShareMemForTests();
  });

  it("cleans typed names", () => {
    expect(cleanStudioName("  Teratai   Weddings ")).toBe("Teratai Weddings");
    expect(cleanStudioName("   ")).toBeNull();
    expect(cleanStudioName(42)).toBeNull();
    expect(cleanStudioName("x".repeat(80))).toHaveLength(60);
  });

  it("starts empty, saves through PATCH /api/auth/me and rejects blanks and signed-out calls", async () => {
    const { user } = await upsertGoogleUser({ sub: "g-studio", email: "studio@example.com", emailVerified: true, name: "Nur" });
    const { cookieValue } = await createSession(user.id);
    expect(await getStudioName(user.id)).toBeNull();

    const blank = await patchMe(req("/api/auth/me", cookieValue, { method: "PATCH", body: JSON.stringify({ studioName: "  " }) }));
    expect(blank.status).toBe(400);

    const signedOut = await patchMe(req("/api/auth/me", null, { method: "PATCH", body: JSON.stringify({ studioName: "X" }) }));
    expect(signedOut.status).toBe(401);

    const ok = await patchMe(req("/api/auth/me", cookieValue, { method: "PATCH", body: JSON.stringify({ studioName: " Teratai Weddings " }) }));
    expect(ok.status).toBe(200);
    expect(await getStudioName(user.id)).toBe("Teratai Weddings");

    const me = await getMe(req("/api/auth/me", cookieValue));
    expect((await me.json()).studio).toBe("Teratai Weddings");
  });

  it("shows the publishing planner's studio name on the guest page data", async () => {
    const { user } = await upsertGoogleUser({ sub: "g-share", email: "share@example.com", emailVerified: true, name: "Aina" });
    const { cookieValue } = await createSession(user.id);
    const db = seedDB();
    const ev = { ...db.events[0], share: { ...db.events[0].share, slug: "studio-name-test", published: true } };
    await putShareForUser("studio-name-test", ev, [], user.id);

    const params = { params: Promise.resolve({ slug: "studio-name-test" }) };
    const before = await (await getShareRoute(req("/api/share/studio-name-test", null), params)).json();
    expect(before.studio).toBeUndefined();

    await patchMe(req("/api/auth/me", cookieValue, { method: "PATCH", body: JSON.stringify({ studioName: "Aina Events" }) }));
    const after = await (await getShareRoute(req("/api/share/studio-name-test", null), params)).json();
    expect(after.studio).toBe("Aina Events");
  });
});
