import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as generateRoute } from "@/app/api/hi3d/generate/route";
import { GET as taskRoute } from "@/app/api/hi3d/task/[id]/route";
import { POST as reconcileRoute } from "@/app/api/admin/jobs/[id]/reconcile/route";
import { SESSION_COOKIE_NAME, createSession } from "@/lib/auth/session";
import { upsertGoogleUser } from "@/lib/auth/users";
import {
  QuotaError,
  adjustUserAllowance,
  getCreditSummary,
  listJobsForUser,
  listLedgerForUser,
  releaseJob,
  saveQuoteRecord,
  settleJob,
} from "@/lib/credits/server";
import { Hi3dError } from "@/lib/hi3d/core";
import {
  MAX_CREDITS,
  quoteModelForUser,
  resetHi3dRuntimeForTests,
  setHi3dToolCallerForTests,
  startModelForUser,
} from "@/lib/hi3d/server";
import { BRAND } from "@/lib/styles";
import { resetLocalStateForTests } from "@/lib/server/local-state";

function reqWithCookie(url: string, cookieValue: string, init?: { method?: string; headers?: HeadersInit; body?: BodyInit }): NextRequest {
  const headers = new Headers(init?.headers);
  headers.set("cookie", `${SESSION_COOKIE_NAME}=${cookieValue}`);
  return new NextRequest(url, { method: init?.method, body: init?.body, headers });
}

describe("Starsight quota ledger, concurrency, idempotency, failure release, and admin reconciliation", () => {
  beforeEach(async () => {
    await resetLocalStateForTests();
    resetHi3dRuntimeForTests();
    process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL = "admin@example.com";
  });

  async function seedAdminAndPlanner() {
    const { user: admin } = await upsertGoogleUser({ sub: "g-adm-q", email: "admin@example.com", emailVerified: true, name: "Admin" });
    const { user: planner } = await upsertGoogleUser({ sub: "g-pln-q", email: "planner@example.com", emailVerified: true, name: "Planner" });
    return { admin, planner };
  }

  it("starts planners at zero, enforces admin grant/reduce with actor & reason, and prevents negative available balance", async () => {
    const { admin, planner } = await seedAdminAndPlanner();

    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 0, reserved: 0, used: 0, available: 0 });

    // Require non-empty reason
    await expect(adjustUserAllowance({ targetUserId: planner.id, actorUserId: admin.id, delta: 50, reason: "" })).rejects.toThrow(QuotaError);

    // Grant 100 demo credits
    const granted = await adjustUserAllowance({ targetUserId: planner.id, actorUserId: admin.id, delta: 100, reason: "Hackathon demo budget" });
    expect(granted.credits).toMatchObject({ allowance: 100, available: 100, reserved: 0, used: 0 });
    expect(granted.ledgerEntry.actorUserId).toBe(admin.id);
    expect(granted.ledgerEntry.reason).toBe("Hackathon demo budget");

    // Reduce 40 -> 60 available
    const reduced = await adjustUserAllowance({ targetUserId: planner.id, actorUserId: admin.id, delta: -40, reason: "Trim unused budget" });
    expect(reduced.credits).toMatchObject({ allowance: 60, available: 60, reserved: 0, used: 0 });

    // Cannot reduce more than remaining available (60)
    await expect(adjustUserAllowance({ targetUserId: planner.id, actorUserId: admin.id, delta: -61, reason: "Over-reduce" })).rejects.toThrow(
      QuotaError,
    );
    expect((await getCreditSummary(planner.id)).available).toBe(60);
  });

  it("uses live Hi3D quote amounts (not fixed cost), enforces per-job cap, and requires explicit user confirmation", async () => {
    const { admin, planner } = await seedAdminAndPlanner();
    await adjustUserAllowance({ targetUserId: planner.id, actorUserId: admin.id, delta: 200, reason: "Demo budget" });
    const plannerSess = await createSession(planner.id);

    setHi3dToolCallerForTests(async (name, args) => {
      if (name === "upload_input") return { file_token: "ft_live" };
      if (name === "quote_generation") {
        // Variable live quote depending on prompt
        const credits = String(args.prompt).includes("huge") ? MAX_CREDITS + 15 : 27;
        return { quote_id: `qt_${credits}`, quote: { estimated_points: credits } };
      }
      if (name === "create_generation") return { task_id: "task_live_27" };
      throw new Error(`unexpected ${name}`);
    });

    // Live 27-credit quote
    const q27 = await quoteModelForUser(planner.id, [{ image: "QUJD", mime: "image/jpeg" }], "small lantern");
    expect(q27.credits).toBe(27);

    // Missing confirmed: true is rejected
    const unconfirmed = await generateRoute(
      reqWithCookie("http://localhost/api/hi3d/generate", plannerSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ quoteId: q27.quoteId }),
      }),
    );
    expect(unconfirmed.status).toBe(400);
    expect(await unconfirmed.json()).toMatchObject({ error: "confirmation_required" });

    // Confirmed live quote settles exactly 27 credits (not a hardcoded 45)
    const confirmed = await generateRoute(
      reqWithCookie("http://localhost/api/hi3d/generate", plannerSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ quoteId: q27.quoteId, confirmed: true }),
      }),
    );
    expect(confirmed.status).toBe(200);
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 200, reserved: 0, used: 27, available: 173 });

    // Quote above per-job cap (MAX_CREDITS) is blocked and charges nothing
    const qHuge = await quoteModelForUser(planner.id, [{ image: "QUJD", mime: "image/jpeg" }], "huge castle");
    await expect(startModelForUser(planner.id, qHuge.quoteId)).rejects.toThrow("limit");
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 200, reserved: 0, used: 27, available: 173 });
  });

  it("never overspends on concurrent submissions with different quotes and never double-debits or double-submits on concurrent retries of the same quote", async () => {
    const { admin, planner } = await seedAdminAndPlanner();
    await adjustUserAllowance({ targetUserId: planner.id, actorUserId: admin.id, delta: 60, reason: "Tight demo budget" });

    // 1. Two DIFFERENT quotes (45 credits each) submitted concurrently against 60 available
    await saveQuoteRecord({ quoteId: "qt_race_a", userId: planner.id, prompt: "A", credits: 45 });
    await saveQuoteRecord({ quoteId: "qt_race_b", userId: planner.id, prompt: "B", credits: 45 });

    let providerCalls = 0;
    setHi3dToolCallerForTests(async (name, args) => {
      if (name === "create_generation") {
        providerCalls++;
        await new Promise((r) => setTimeout(r, 20));
        return { task_id: `task_${String(args.quote_id)}` };
      }
      throw new Error(`unexpected ${name}`);
    });

    const raceResults = await Promise.allSettled([
      startModelForUser(planner.id, "qt_race_a"),
      startModelForUser(planner.id, "qt_race_b"),
    ]);

    const succeeded = raceResults.filter((r) => r.status === "fulfilled");
    const rejected = raceResults.filter((r) => r.status === "rejected");
    expect(succeeded).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(BRAND).toBe("Starsight");
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "insufficient_credits",
      message: expect.stringContaining("Starsight credits"),
    });
    expect(providerCalls).toBe(1);
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 60, reserved: 0, used: 45, available: 15 });

    // 2. Concurrent submissions AND post-settlement retry with the SAME quoteId
    await adjustUserAllowance({ targetUserId: planner.id, actorUserId: admin.id, delta: 85, reason: "Top up for idempotency test" }); // 100 available
    await saveQuoteRecord({ quoteId: "qt_same_retry", userId: planner.id, prompt: "Same", credits: 30 });

    let sameQuoteProviderCalls = 0;
    setHi3dToolCallerForTests(async (name) => {
      if (name === "create_generation") {
        sameQuoteProviderCalls++;
        await new Promise((r) => setTimeout(r, 25));
        return { task_id: "task_same_once" };
      }
      throw new Error(`unexpected ${name}`);
    });

    const [firstAttempt, concurrentDuplicate] = await Promise.allSettled([
      startModelForUser(planner.id, "qt_same_retry"),
      startModelForUser(planner.id, "qt_same_retry"),
    ]);

    // Exactly ONE called Hi3D; the concurrent loser saw in_progress without touching Hi3D
    expect(sameQuoteProviderCalls).toBe(1);
    expect(firstAttempt.status).toBe("fulfilled");
    expect(concurrentDuplicate.status).toBe("rejected");
    expect((concurrentDuplicate as PromiseRejectedResult).reason).toMatchObject({ code: "in_progress" });

    // Subsequent retry returns the settled task idempotently WITHOUT calling Hi3D or debiting again
    const retry = await startModelForUser(planner.id, "qt_same_retry");
    expect(retry.idempotent).toBe(true);
    expect(retry.taskId).toBe("task_same_once");
    expect(sameQuoteProviderCalls).toBe(1);
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 145, reserved: 0, used: 75, available: 70 });

    // Repeating settleJob directly is also strictly idempotent (never debits twice)
    const job = (await listJobsForUser(planner.id)).find((j) => j.quoteId === "qt_same_retry")!;
    const secondSettle = await settleJob({ jobId: job.id, providerTaskId: "task_same_once" });
    expect(secondSettle.alreadyApplied).toBe(true);
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 145, reserved: 0, used: 75, available: 70 });
  });

  it("releases credits on definitive uncharged failure and auto-refunds explicit provider refunds once", async () => {
    const { admin, planner } = await seedAdminAndPlanner();
    await adjustUserAllowance({ targetUserId: planner.id, actorUserId: admin.id, delta: 100, reason: "Demo budget" });
    const plannerSess = await createSession(planner.id);

    // Definitive uncharged provider rejection releases reservation back to available
    await saveQuoteRecord({ quoteId: "qt_uncharged_fail", userId: planner.id, prompt: "bad", credits: 40 });
    setHi3dToolCallerForTests(async (name) => {
      if (name === "create_generation") throw new Hi3dError("Quote rejected by Hi3D before billing.", "tool");
      throw new Error(`unexpected ${name}`);
    });

    await expect(startModelForUser(planner.id, "qt_uncharged_fail")).rejects.toThrow("rejected by Hi3D");
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 100, reserved: 0, used: 0, available: 100 });

    const rejectedJob = (await listJobsForUser(planner.id)).find((j) => j.quoteId === "qt_uncharged_fail")!;
    expect(rejectedJob.creditState).toBe("released");
    expect(rejectedJob.providerStatus).toBe("rejected");
    // Re-releasing is idempotent
    expect((await releaseJob({ jobId: rejectedJob.id, providerStatus: "rejected", errorMessage: "dup" })).alreadyApplied).toBe(true);
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 100, reserved: 0, used: 0, available: 100 });

    // Accepted task that later fails with explicit provider refund flag -> refunded once
    await saveQuoteRecord({ quoteId: "qt_later_refund", userId: planner.id, prompt: "ok", credits: 35 });
    setHi3dToolCallerForTests(async (name) => {
      if (name === "create_generation") return { task_id: "task_refund_1" };
      if (name === "get_task") return { status: "failed", error: "mesh failed", refunded: true };
      throw new Error(`unexpected ${name}`);
    });

    await startModelForUser(planner.id, "qt_later_refund");
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 100, reserved: 0, used: 35, available: 65 });

    // Polling get_task triggers automatic one-time refund
    const poll1 = await taskRoute(reqWithCookie("http://localhost/api/hi3d/task/task_refund_1", plannerSess.cookieValue), {
      params: Promise.resolve({ id: "task_refund_1" }),
    });
    expect(poll1.status).toBe(200);
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 100, reserved: 0, used: 0, available: 100 });

    // Polling a second time does NOT refund twice!
    const poll2 = await taskRoute(reqWithCookie("http://localhost/api/hi3d/task/task_refund_1", plannerSess.cookieValue), {
      params: Promise.resolve({ id: "task_refund_1" }),
    });
    expect(poll2.status).toBe(200);
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 100, reserved: 0, used: 0, available: 100 });
  });

  it("keeps ambiguous submissions reserved, prevents duplicate provider calls, and reconciles via admin settle or release", async () => {
    const { admin, planner } = await seedAdminAndPlanner();
    await adjustUserAllowance({ targetUserId: planner.id, actorUserId: admin.id, delta: 100, reason: "Demo budget" });
    const adminSess = await createSession(admin.id);
    const plannerSess = await createSession(planner.id);

    // Ambiguous submission #1 (network drop): admin reconciles as RELEASE
    await saveQuoteRecord({ quoteId: "qt_ambig_1", userId: planner.id, prompt: "drop", credits: 45 });
    let calls1 = 0;
    setHi3dToolCallerForTests(async (name) => {
      if (name === "create_generation") {
        calls1++;
        throw new Hi3dError("Could not reach Hi3D.", "network");
      }
      throw new Error(`unexpected ${name}`);
    });

    await expect(startModelForUser(planner.id, "qt_ambig_1")).rejects.toMatchObject({ code: "ambiguous" });
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 100, reserved: 45, used: 0, available: 55 });

    // Retrying the same quote is BLOCKED without calling Hi3D again!
    await expect(startModelForUser(planner.id, "qt_ambig_1")).rejects.toMatchObject({ code: "ambiguous" });
    expect(calls1).toBe(1);

    const job1 = (await listJobsForUser(planner.id)).find((j) => j.quoteId === "qt_ambig_1")!;
    expect(job1.providerStatus).toBe("ambiguous");
    expect(job1.creditState).toBe("reserved");

    // Planner cannot reconcile their own ambiguous job
    const plannerRecon = await reconcileRoute(
      reqWithCookie(`http://localhost/api/admin/jobs/${job1.id}/reconcile`, plannerSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "release", reason: "trying myself" }),
      }),
      { params: Promise.resolve({ id: job1.id }) },
    );
    expect(plannerRecon.status).toBe(403);

    // Admin releases job1 after checking Hi3D console
    const adminRelease = await reconcileRoute(
      reqWithCookie(`http://localhost/api/admin/jobs/${job1.id}/reconcile`, adminSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "release", reason: "Verified no charge in Hi3D history" }),
      }),
      { params: Promise.resolve({ id: job1.id }) },
    );
    expect(adminRelease.status).toBe(200);
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 100, reserved: 0, used: 0, available: 100 });

    // Ambiguous submission #2 (reply missing task_id): admin reconciles as SETTLE
    await saveQuoteRecord({ quoteId: "qt_ambig_2", userId: planner.id, prompt: "no-id", credits: 45 });
    setHi3dToolCallerForTests(async () => ({ ok: true })); // missing task_id -> ambiguous!
    await expect(startModelForUser(planner.id, "qt_ambig_2")).rejects.toMatchObject({ code: "ambiguous" });
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 100, reserved: 45, used: 0, available: 55 });

    const job2 = (await listJobsForUser(planner.id)).find((j) => j.quoteId === "qt_ambig_2")!;
    const adminSettle = await reconcileRoute(
      reqWithCookie(`http://localhost/api/admin/jobs/${job2.id}/reconcile`, adminSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "settle",
          providerTaskId: "task_confirmed_in_console",
          reason: "Verified charged task in Hi3D history",
        }),
      }),
      { params: Promise.resolve({ id: job2.id }) },
    );
    expect(adminSettle.status).toBe(200);
    expect(await getCreditSummary(planner.id)).toMatchObject({ allowance: 100, reserved: 0, used: 45, available: 55 });

    // Verify full transition history recorded with actor & reason
    const ledger = await listLedgerForUser(planner.id);
    const reconReleaseEntry = ledger.find((l) => l.eventType === "reconcile_release");
    const reconSettleEntry = ledger.find((l) => l.eventType === "reconcile_settle");
    expect(reconReleaseEntry?.actorUserId).toBe(admin.id);
    expect(reconReleaseEntry?.reason).toContain("no charge");
    expect(reconSettleEntry?.actorUserId).toBe(admin.id);
    expect(reconSettleEntry?.reason).toContain("Verified charged task");
  });
});
