import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as getWorkspace } from "@/app/api/workspace/route";
import { POST as importWorkspace } from "@/app/api/workspace/import/route";
import { GET as getEventRoute, PUT as putEventRoute, DELETE as deleteEventRoute } from "@/app/api/events/[id]/route";
import { GET as listAssetsRoute, POST as uploadAssetRoute } from "@/app/api/assets/route";
import { PATCH as renameAssetRoute, DELETE as deleteAssetRoute } from "@/app/api/assets/[id]/route";
import { GET as getAssetContentRoute } from "@/app/api/assets/[id]/content/route";
import { GET as getShareRoute, PUT as putShareRoute, DELETE as deleteShareRoute } from "@/app/api/share/[slug]/route";
import { POST as claimShareRoute } from "@/app/api/share/[slug]/claim/route";
import { POST as postFeedbackRoute } from "@/app/api/share/[slug]/feedback/route";
import { GET as getShareModelRoute } from "@/app/api/share/[slug]/models/[id]/route";
import { POST as quoteRoute } from "@/app/api/hi3d/quote/route";
import { POST as generateRoute } from "@/app/api/hi3d/generate/route";
import { GET as getTaskRoute } from "@/app/api/hi3d/task/[id]/route";
import { GET as getTaskModelRoute } from "@/app/api/hi3d/task/[id]/model/route";
import { assetIdFromHash, assetRef } from "@/lib/assets";
import { SESSION_COOKIE_NAME, createSession } from "@/lib/auth/session";
import { upsertGoogleUser } from "@/lib/auth/users";
import { adjustUserAllowance } from "@/lib/credits/server";
import { resetHi3dRuntimeForTests, setHi3dToolCallerForTests } from "@/lib/hi3d/server";
import { baseEvent, seedDB } from "@/lib/seed";
import { resetLocalStateForTests } from "@/lib/server/local-state";
import { putShare, resetShareMemForTests } from "@/lib/share-server";
import type { WeddingEvent } from "@/lib/types";

function makeGlbBytes(tag: string): Uint8Array {
  const payload = Buffer.from(tag, "utf8");
  const out = new Uint8Array(12 + payload.length);
  out[0] = 0x67; // g
  out[1] = 0x6c; // l
  out[2] = 0x54; // T
  out[3] = 0x46; // F
  out[4] = 2;
  out.set(payload, 12);
  return out;
}

function reqWithCookie(url: string, cookieValue: string | null, init?: { method?: string; headers?: HeadersInit; body?: BodyInit }): NextRequest {
  const headers = new Headers(init?.headers);
  if (cookieValue) headers.set("cookie", `${SESSION_COOKIE_NAME}=${cookieValue}`);
  return new NextRequest(url, { method: init?.method, body: init?.body, headers });
}

describe("cross-user isolation, cross-device persistence, private assets, guest shares, and legacy migration", () => {
  beforeEach(async () => {
    await resetLocalStateForTests();
    resetShareMemForTests();
    resetHi3dRuntimeForTests();
    delete process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL;
    delete process.env.PROTODROP_BOOTSTRAP_ADMIN_GOOGLE_SUB;
  });

  it("isolates draft events and private assets across users while allowing the owner to resume from another device", async () => {
    const { user: alice } = await upsertGoogleUser({ sub: "g-alice", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const { user: bob } = await upsertGoogleUser({ sub: "g-bob", email: "bob@example.com", emailVerified: true, name: "Bob" });

    const aliceDevice1 = await createSession(alice.id);
    const aliceDevice2 = await createSession(alice.id);
    const bobSession = await createSession(bob.id);

    // Alice saves a private draft event
    const draft: WeddingEvent = {
      ...baseEvent({ id: "e-alice-secret", style: "garden" }),
      couple: "Alice Private Draft",
      referenceImage: "data:image/png;base64,PRIVATEPHOTO",
      notes: "Confidential budget details",
    };
    const putEv = await putEventRoute(
      reqWithCookie(`http://localhost/api/events/${draft.id}`, aliceDevice1.cookieValue, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: draft }),
      }),
      { params: Promise.resolve({ id: draft.id }) },
    );
    expect(putEv.status).toBe(200);

    // Alice resumes the draft on Device 2
    const device2Ws = await getWorkspace(reqWithCookie("http://localhost/api/workspace", aliceDevice2.cookieValue));
    expect(device2Ws.status).toBe(200);
    const device2Body = (await device2Ws.json()) as { events: WeddingEvent[] };
    expect(device2Body.events.some((e) => e.id === draft.id && e.couple === "Alice Private Draft")).toBe(true);

    // Bob cannot read or delete Alice's draft
    expect(
      (await getEventRoute(reqWithCookie(`http://localhost/api/events/${draft.id}`, bobSession.cookieValue), { params: Promise.resolve({ id: draft.id }) }))
        .status,
    ).toBe(404);
    await deleteEventRoute(
      reqWithCookie(`http://localhost/api/events/${draft.id}`, bobSession.cookieValue, { method: "DELETE" }),
      { params: Promise.resolve({ id: draft.id }) },
    );
    expect(
      (await getEventRoute(reqWithCookie(`http://localhost/api/events/${draft.id}`, aliceDevice2.cookieValue), { params: Promise.resolve({ id: draft.id }) }))
        .status,
    ).toBe(200);

    // Alice uploads a private 3D GLB asset
    const privateGlb = makeGlbBytes("alice-private-draft-model");
    const form = new FormData();
    form.set("file", new File([Buffer.from(privateGlb)], "secret-arch.glb", { type: "model/gltf-binary" }));
    form.set("kind", "model");
    form.set("name", "Secret Arch");
    const upRes = await uploadAssetRoute(reqWithCookie("http://localhost/api/assets", aliceDevice1.cookieValue, { method: "POST", body: form }));
    expect(upRes.status).toBe(200);
    const { asset } = (await upRes.json()) as { asset: { id: string } };
    expect(asset.id).toBe(assetIdFromHash(createHash("sha256").update(privateGlb).digest("hex")));

    // Alice reads it on Device 2; Bob & unauthenticated guests are blocked!
    const aliceDownload = await getAssetContentRoute(
      reqWithCookie(`http://localhost/api/assets/${asset.id}/content`, aliceDevice2.cookieValue),
      { params: Promise.resolve({ id: asset.id }) },
    );
    expect(aliceDownload.status).toBe(200);
    expect(aliceDownload.headers.get("cache-control")).toContain("private");

    expect(
      (
        await getAssetContentRoute(reqWithCookie(`http://localhost/api/assets/${asset.id}/content`, bobSession.cookieValue), {
          params: Promise.resolve({ id: asset.id }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await getAssetContentRoute(reqWithCookie(`http://localhost/api/assets/${asset.id}/content`, null), {
          params: Promise.resolve({ id: asset.id }),
        })
      ).status,
    ).toBe(401);

    // Bob cannot list, rename, or delete Alice's private asset
    const bobList = (await (await listAssetsRoute(reqWithCookie("http://localhost/api/assets", bobSession.cookieValue))).json()) as {
      assets: { id: string }[];
    };
    expect(bobList.assets.some((a) => a.id === asset.id)).toBe(false);
    expect(
      (
        await renameAssetRoute(
          reqWithCookie(`http://localhost/api/assets/${asset.id}`, bobSession.cookieValue, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "Stolen" }),
          }),
          { params: Promise.resolve({ id: asset.id }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await deleteAssetRoute(reqWithCookie(`http://localhost/api/assets/${asset.id}`, bobSession.cookieValue, { method: "DELETE" }), {
          params: Promise.resolve({ id: asset.id }),
        })
      ).status,
    ).toBe(404);
  });

  it("publishes only explicitly used models for guests, enforces revision-scoped feedback, and blocks cross-user share overwrites", async () => {
    const { user: alice } = await upsertGoogleUser({ sub: "g-alice-pub", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const { user: bob } = await upsertGoogleUser({ sub: "g-bob-pub", email: "bob@example.com", emailVerified: true, name: "Bob" });
    const aliceSess = await createSession(alice.id);
    const bobSess = await createSession(bob.id);

    // Upload TWO private GLBs: one used in published proposal, one kept private in drafts
    const publishedGlb = makeGlbBytes("published-pelamin-glb");
    const privateUnusedGlb = makeGlbBytes("private-unused-glb");
    const upload = async (bytes: Uint8Array, name: string) => {
      const f = new FormData();
      f.set("file", new File([Buffer.from(bytes)], `${name}.glb`, { type: "model/gltf-binary" }));
      f.set("kind", "model");
      f.set("name", name);
      const r = await uploadAssetRoute(reqWithCookie("http://localhost/api/assets", aliceSess.cookieValue, { method: "POST", body: f }));
      return ((await r.json()) as { asset: { id: string } }).asset.id;
    };
    const publishedAssetId = await upload(publishedGlb, "Published Model");
    const unusedAssetId = await upload(privateUnusedGlb, "Private Unused Model");

    const seeded = seedDB();
    const item = { ...seeded.items[0], id: "it-used", modelUrl: assetRef(publishedAssetId) };
    const ev: WeddingEvent = {
      ...seeded.events[0],
      id: "e-pub-1",
      referenceImage: "data:image/png;base64,PRIVATEINSPIRATION",
      placements: [{ id: "pl-1", itemId: item.id, qty: 1, xCm: 0, zCm: 0, rotationDeg: 0, tint: null }],
      share: { slug: "alice-wedding", published: true, showBudget: true, publishedAt: Date.now() },
    };

    // Unauthenticated publish rejected
    expect(
      (
        await putShareRoute(
          reqWithCookie("http://localhost/api/share/alice-wedding", null, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ event: ev, items: [item] }),
          }),
          { params: Promise.resolve({ slug: "alice-wedding" }) },
        )
      ).status,
    ).toBe(401);

    // Alice publishes revision 1
    const pub1 = await putShareRoute(
      reqWithCookie("http://localhost/api/share/alice-wedding", aliceSess.cookieValue, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: ev, items: [item] }),
      }),
      { params: Promise.resolve({ slug: "alice-wedding" }) },
    );
    expect(pub1.status).toBe(200);
    const pub1Body = (await pub1.json()) as { revision: number; missingModels: string[] };
    expect(pub1Body.revision).toBe(1);
    expect(pub1Body.missingModels).toEqual([]); // auto-promoted from Alice's private store!

    // Guest reads proposal without auth: gets revision 1, no private referenceImage, published model accessible, unused private model 404!
    const guestGet = await getShareRoute(reqWithCookie("http://localhost/api/share/alice-wedding", null), {
      params: Promise.resolve({ slug: "alice-wedding" }),
    });
    expect(guestGet.status).toBe(200);
    const snap = (await guestGet.json()) as { revision: number; event: WeddingEvent };
    expect(snap.revision).toBe(1);
    expect(snap.event.referenceImage).toBeNull();

    expect(
      (
        await getShareModelRoute(reqWithCookie(`http://localhost/api/share/alice-wedding/models/${publishedAssetId}`, null), {
          params: Promise.resolve({ slug: "alice-wedding", id: publishedAssetId }),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await getShareModelRoute(reqWithCookie(`http://localhost/api/share/alice-wedding/models/${unusedAssetId}`, null), {
          params: Promise.resolve({ slug: "alice-wedding", id: unusedAssetId }),
        })
      ).status,
    ).toBe(404);

    // Bob cannot overwrite or delete Alice's published proposal
    expect(
      (
        await putShareRoute(
          reqWithCookie("http://localhost/api/share/alice-wedding", bobSess.cookieValue, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ event: ev, items: [item] }),
          }),
          { params: Promise.resolve({ slug: "alice-wedding" }) },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await deleteShareRoute(reqWithCookie("http://localhost/api/share/alice-wedding", bobSess.cookieValue, { method: "DELETE" }), {
          params: Promise.resolve({ slug: "alice-wedding" }),
        })
      ).status,
    ).toBe(403);

    // Alice updates to revision 2
    const pub2 = await putShareRoute(
      reqWithCookie("http://localhost/api/share/alice-wedding", aliceSess.cookieValue, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: { ...ev, guests: 500 }, items: [item] }),
      }),
      { params: Promise.resolve({ slug: "alice-wedding" }) },
    );
    expect(((await pub2.json()) as { revision: number }).revision).toBe(2);

    // Guest feedback for stale revision 1 is rejected with 409 stale_revision
    const staleFb = await postFeedbackRoute(
      reqWithCookie("http://localhost/api/share/alice-wedding/feedback", null, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Aisyah", decision: "approve", note: "", revision: 1 }),
      }),
      { params: Promise.resolve({ slug: "alice-wedding" }) },
    );
    expect(staleFb.status).toBe(409);
    expect(await staleFb.json()).toMatchObject({ error: "stale_revision", currentRevision: 2 });

    // Guest feedback for current revision 2 succeeds and records revision 2
    const goodFb = await postFeedbackRoute(
      reqWithCookie("http://localhost/api/share/alice-wedding/feedback", null, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Aisyah", decision: "approve", note: "Looks great!", revision: 2 }),
      }),
      { params: Promise.resolve({ slug: "alice-wedding" }) },
    );
    expect(goodFb.status).toBe(200);
    const fbBody = (await goodFb.json()) as { revision: number; feedback: { revision?: number }[] };
    expect(fbBody.revision).toBe(2);
    expect(fbBody.feedback.at(-1)?.revision).toBe(2);
  });

  it("keeps legacy read links working and requires legacy browser token proof before migrating write ownership", async () => {
    const legacyToken = "legacy-browser-token-0123456789";
    const wrongToken = "wrong-browser-token-9876543210";
    const seeded = seedDB();
    const legacyEv: WeddingEvent = {
      ...seeded.events[0],
      id: "e-legacy-1",
      share: { slug: "legacy-couple", published: true, showBudget: true, publishedAt: Date.now() },
    };

    // Simulate a pre-OAuth share row (owner_user_id === null, legacy browser token hash only)
    await putShare("legacy-couple", legacyEv, seeded.items, legacyToken);

    // Guest read link STILL works unauthenticated!
    const guestRead = await getShareRoute(reqWithCookie("http://localhost/api/share/legacy-couple", null), {
      params: Promise.resolve({ slug: "legacy-couple" }),
    });
    expect(guestRead.status).toBe(200);

    const { user: alice } = await upsertGoogleUser({ sub: "g-alice-leg", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const { user: bob } = await upsertGoogleUser({ sub: "g-bob-leg", email: "bob@example.com", emailVerified: true, name: "Bob" });
    const aliceSess = await createSession(alice.id);
    const bobSess = await createSession(bob.id);

    // Bob cannot write directly to the unmigrated legacy slug
    const bobWrite = await putShareRoute(
      reqWithCookie("http://localhost/api/share/legacy-couple", bobSess.cookieValue, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: legacyEv, items: seeded.items }),
      }),
      { params: Promise.resolve({ slug: "legacy-couple" }) },
    );
    expect(bobWrite.status).toBe(403);
    expect(await bobWrite.json()).toMatchObject({ error: "legacy_claim_required" });

    // Bob cannot claim with a wrong legacy token
    const badClaim = await claimShareRoute(
      reqWithCookie("http://localhost/api/share/legacy-couple/claim", bobSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ legacyToken: wrongToken }),
      }),
      { params: Promise.resolve({ slug: "legacy-couple" }) },
    );
    expect(badClaim.status).toBe(403);

    // Bob importing local browser data with wrong token gets the draft WITHOUT stealing the proposal link!
    const bobImport = await importWorkspace(
      reqWithCookie("http://localhost/api/workspace/import", bobSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ db: { version: 5, events: [legacyEv], items: seeded.items }, legacyShareToken: wrongToken }),
      }),
    );
    expect(bobImport.status).toBe(200);
    const bobImportBody = (await bobImport.json()) as { claimedSlugs: string[]; skippedSlugs: { slug: string }[] };
    expect(bobImportBody.claimedSlugs).toEqual([]);
    expect(bobImportBody.skippedSlugs.map((s) => s.slug)).toEqual(["legacy-couple"]);

    // Alice proves ownership with the real legacy browser token -> ownership migrates cleanly
    const goodClaim = await claimShareRoute(
      reqWithCookie("http://localhost/api/share/legacy-couple/claim", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ legacyToken }),
      }),
      { params: Promise.resolve({ slug: "legacy-couple" }) },
    );
    expect(goodClaim.status).toBe(200);

    // Now Alice can update it, and Bob CANNOT claim it even if he later learns the legacy token!
    const aliceUpdate = await putShareRoute(
      reqWithCookie("http://localhost/api/share/legacy-couple", aliceSess.cookieValue, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event: legacyEv, items: seeded.items }),
      }),
      { params: Promise.resolve({ slug: "legacy-couple" }) },
    );
    expect(aliceUpdate.status).toBe(200);

    const lateBobClaim = await claimShareRoute(
      reqWithCookie("http://localhost/api/share/legacy-couple/claim", bobSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ legacyToken }),
      }),
      { params: Promise.resolve({ slug: "legacy-couple" }) },
    );
    expect(lateBobClaim.status).toBe(403);
  });

  it("binds Hi3D quotes, tasks, and model downloads strictly to the initiating planner", async () => {
    process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL = "admin@example.com";
    const { user: admin } = await upsertGoogleUser({ sub: "g-adm-own", email: "admin@example.com", emailVerified: true, name: "Admin" });
    const { user: alice } = await upsertGoogleUser({ sub: "g-alice-own", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const { user: bob } = await upsertGoogleUser({ sub: "g-bob-own", email: "bob@example.com", emailVerified: true, name: "Bob" });

    await adjustUserAllowance({ targetUserId: alice.id, actorUserId: admin.id, delta: 100, reason: "Demo budget" });
    await adjustUserAllowance({ targetUserId: bob.id, actorUserId: admin.id, delta: 100, reason: "Demo budget" });

    const aliceSess = await createSession(alice.id);
    const bobSess = await createSession(bob.id);

    setHi3dToolCallerForTests(async (name) => {
      if (name === "upload_input") return { file_token: "ft_own" };
      if (name === "quote_generation") return { quote_id: "qt_alice_only", quote: { estimated_points: 40 } };
      if (name === "create_generation") return { task_id: "task_alice_12345" };
      if (name === "get_task") return { status: "running", progress: 50 };
      throw new Error(`unexpected ${name}`);
    });

    const qRes = await quoteRoute(
      reqWithCookie("http://localhost/api/hi3d/quote", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ references: [{ image: "QUJD", mime: "image/jpeg" }], prompt: "pelamin" }),
      }),
    );
    expect(qRes.status).toBe(200);

    // Bob cannot submit Alice's quote
    const bobGen = await generateRoute(
      reqWithCookie("http://localhost/api/hi3d/generate", bobSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ quoteId: "qt_alice_only", confirmed: true }),
      }),
    );
    expect(bobGen.status).toBe(403);

    // Alice submits her own quote
    const aliceGen = await generateRoute(
      reqWithCookie("http://localhost/api/hi3d/generate", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ quoteId: "qt_alice_only", confirmed: true }),
      }),
    );
    expect(aliceGen.status).toBe(200);

    // Bob cannot poll Alice's task or download Alice's model
    expect(
      (
        await getTaskRoute(reqWithCookie("http://localhost/api/hi3d/task/task_alice_12345", bobSess.cookieValue), {
          params: Promise.resolve({ id: "task_alice_12345" }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await getTaskModelRoute(reqWithCookie("http://localhost/api/hi3d/task/task_alice_12345/model", bobSess.cookieValue), {
          params: Promise.resolve({ id: "task_alice_12345" }),
        })
      ).status,
    ).toBe(403);

    // Alice can poll her own task
    expect(
      (
        await getTaskRoute(reqWithCookie("http://localhost/api/hi3d/task/task_alice_12345", aliceSess.cookieValue), {
          params: Promise.resolve({ id: "task_alice_12345" }),
        })
      ).status,
    ).toBe(200);
  });
});
