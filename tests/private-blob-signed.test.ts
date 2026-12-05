import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as listAssetsRoute, POST as directUploadAssetRoute } from "@/app/api/assets/route";
import { POST as presignedUploadRoute } from "@/app/api/assets/upload/route";
import { POST as finalizeUploadRoute } from "@/app/api/assets/finalize/route";
import { GET as getAssetContentRoute } from "@/app/api/assets/[id]/content/route";
import { POST as quoteRoute } from "@/app/api/hi3d/quote/route";
import { POST as generateRoute } from "@/app/api/hi3d/generate/route";
import { GET as getTaskModelRoute } from "@/app/api/hi3d/task/[id]/model/route";
import { clearAssetClientState, uploadPrivateAssetBlob } from "@/lib/asset-store";
import { MODEL_MAX_BYTES, PHOTO_MAX_BYTES, assetIdFromHash } from "@/lib/assets";
import { SESSION_COOKIE_NAME, createSession } from "@/lib/auth/session";
import { upsertGoogleUser } from "@/lib/auth/users";
import { adjustUserAllowance } from "@/lib/credits/server";
import { resetHi3dRuntimeForTests, setHi3dToolCallerForTests } from "@/lib/hi3d/server";
import {
  savePrivateFile,
  setPrivateBlobDriverForTests,
  type PrivateBlobDriver,
} from "@/lib/server/files";
import { resetLocalStateForTests } from "@/lib/server/local-state";

const TEST_PRIVATE_TOKEN = "vercel_blob_rw_testprivate01_secret123456";
const STORE_HOST = "testprivate01.private.blob.vercel-storage.com";

const uploadPresignedMock = vi.hoisted(() => vi.fn());
vi.mock("@vercel/blob/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@vercel/blob/client")>();
  return { ...actual, uploadPresigned: uploadPresignedMock };
});

function makeGlbOfSize(sizeBytes: number, seedByte = 0x2a): Uint8Array {
  const out = new Uint8Array(sizeBytes);
  out[0] = 0x67; // g
  out[1] = 0x6c; // l
  out[2] = 0x54; // T
  out[3] = 0x46; // F
  out[4] = 2; // glTF v2
  out.fill(seedByte, 12);
  return out;
}

function reqWithCookie(
  url: string,
  cookieValue: string | null,
  init?: { method?: string; headers?: HeadersInit; body?: BodyInit },
): NextRequest {
  const headers = new Headers(init?.headers);
  if (cookieValue) headers.set("cookie", `${SESSION_COOKIE_NAME}=${cookieValue}`);
  return new NextRequest(url, { method: init?.method, body: init?.body, headers });
}

interface StoredBlobObj {
  pathname: string;
  url: string;
  contentType: string;
  bytes: Uint8Array;
}

function createInMemoryPrivateBlobMock() {
  const store = new Map<string, StoredBlobObj>();
  const issuedTokens: {
    pathname?: string;
    operations?: string[];
    validUntil?: number;
    allowedContentTypes?: string[];
    maximumSizeInBytes?: number;
  }[] = [];
  const deletedUrls: string[] = [];

  const toUrl = (pathname: string) => `https://${STORE_HOST}/${pathname}`;

  /** Simulates Vercel Private Blob honoring signed `vercel-blob-allow-overwrite` on direct browser PUT. */
  const putWithPresignedPayload = (
    pathname: string,
    presignedUrlPayload: { params: Record<string, string> },
    bytes: Uint8Array,
    contentType: string,
  ): { ok: true } | { ok: false; status: number; error: string } => {
    const allowOverwrite = presignedUrlPayload.params["vercel-blob-allow-overwrite"] === "true";
    if (store.has(pathname) && !allowOverwrite) {
      return { ok: false, status: 409, error: "This blob already exists and allowOverwrite is false." };
    }
    store.set(pathname, { pathname, url: toUrl(pathname), contentType, bytes: new Uint8Array(bytes) });
    return { ok: true };
  };

  const driver: Partial<PrivateBlobDriver> = {
    // Keep real `@vercel/blob` `presignUrl` to exercise actual HMAC signing & URL construction!
    issueSignedToken: (async (opts: {
      pathname?: string;
      operations?: string[];
      validUntil?: number;
      allowedContentTypes?: string[];
      maximumSizeInBytes?: number;
    }) => {
      issuedTokens.push({ ...opts });
      const payload = Buffer.from(
        JSON.stringify({
          storeId: "store_testprivate01",
          pathname: opts.pathname,
          operations: opts.operations,
          validUntil: opts.validUntil,
          allowedContentTypes: opts.allowedContentTypes,
          maximumSizeInBytes: opts.maximumSizeInBytes,
        }),
      ).toString("base64url");
      return {
        delegationToken: `${payload}.mock-delegation-sig`,
        clientSigningToken: "test-client-signing-token-secret-32b",
      };
    }) as PrivateBlobDriver["issueSignedToken"],

    put: (async (pathname: string, body: unknown, opts?: { contentType?: string }) => {
      const bytes =
        body instanceof Uint8Array
          ? new Uint8Array(body)
          : Buffer.isBuffer(body)
            ? new Uint8Array(body)
            : new Uint8Array(Buffer.from(String(body)));
      const url = toUrl(pathname);
      store.set(pathname, {
        pathname,
        url,
        contentType: opts?.contentType ?? "application/octet-stream",
        bytes,
      });
      return {
        url,
        downloadUrl: url,
        pathname,
        contentType: opts?.contentType ?? "application/octet-stream",
        contentDisposition: "inline",
        etag: "mock-etag",
      };
    }) as PrivateBlobDriver["put"],

    head: (async (pathnameOrUrl: string) => {
      const key = pathnameOrUrl.startsWith("https://")
        ? new URL(pathnameOrUrl).pathname.replace(/^\/+/, "")
        : pathnameOrUrl;
      const hit = store.get(key);
      if (!hit) throw new Error("BlobNotFoundError");
      return {
        url: hit.url,
        downloadUrl: hit.url,
        pathname: hit.pathname,
        size: hit.bytes.length,
        contentType: hit.contentType,
        contentDisposition: "inline",
        cacheControl: "private, no-store",
        uploadedAt: new Date(),
        etag: "mock-etag",
      };
    }) as PrivateBlobDriver["head"],

    get: (async (pathnameOrUrl: string) => {
      const key = pathnameOrUrl.startsWith("https://")
        ? new URL(pathnameOrUrl).pathname.replace(/^\/+/, "")
        : pathnameOrUrl;
      const hit = store.get(key);
      if (!hit) return null;
      const chunkSize = 256 * 1024;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let off = 0; off < hit.bytes.length; off += chunkSize) {
            controller.enqueue(hit.bytes.subarray(off, Math.min(off + chunkSize, hit.bytes.length)));
          }
          controller.close();
        },
      });
      return {
        statusCode: 200,
        stream,
        headers: new Headers({ "content-type": hit.contentType }),
        blob: {
          url: hit.url,
          downloadUrl: hit.url,
          pathname: hit.pathname,
          size: hit.bytes.length,
          contentType: hit.contentType,
          contentDisposition: "inline",
          cacheControl: "private, no-store",
          uploadedAt: new Date(),
          etag: "mock-etag",
        },
      };
    }) as PrivateBlobDriver["get"],

    list: (async (opts?: { prefix?: string }) => {
      const prefix = opts?.prefix ?? "";
      const blobs = [...store.values()]
        .filter((b) => b.pathname.startsWith(prefix))
        .map((b) => ({
          url: b.url,
          downloadUrl: b.url,
          pathname: b.pathname,
          size: b.bytes.length,
          uploadedAt: new Date(),
          etag: "mock-etag",
        }));
      return { blobs, hasMore: false };
    }) as PrivateBlobDriver["list"],

    del: (async (urls: string | string[]) => {
      const arr = Array.isArray(urls) ? urls : [urls];
      for (const u of arr) {
        deletedUrls.push(u);
        for (const [k, v] of store.entries()) {
          if (v.url === u || k === u) store.delete(k);
        }
      }
    }) as PrivateBlobDriver["del"],
  };

  return { store, issuedTokens, deletedUrls, driver, toUrl, putWithPresignedPayload };
}

describe("Vercel Private Blob signed upload/read path (> 4.5 MB) and retained local path", () => {
  const prevPrivateToken = process.env.PRIVATE_BLOB_READ_WRITE_TOKEN;
  const prevVercel = process.env.VERCEL;

  beforeEach(async () => {
    await resetLocalStateForTests();
    resetHi3dRuntimeForTests();
    delete process.env.PRIVATE_BLOB_READ_WRITE_TOKEN;
    delete process.env.VERCEL;
    delete process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL;
    delete process.env.PROTODROP_BOOTSTRAP_ADMIN_GOOGLE_SUB;
    setPrivateBlobDriverForTests(null);
  });

  afterEach(() => {
    setPrivateBlobDriverForTests(null);
    if (prevPrivateToken === undefined) delete process.env.PRIVATE_BLOB_READ_WRITE_TOKEN;
    else process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = prevPrivateToken;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  });

  it("uploads, verifies, finalizes, and downloads a > 4.5 MB private GLB via narrowly scoped signed URLs", async () => {
    process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = TEST_PRIVATE_TOKEN;
    process.env.VERCEL = "1";
    const mock = createInMemoryPrivateBlobMock();
    setPrivateBlobDriverForTests(mock.driver);

    const { user: alice } = await upsertGoogleUser({ sub: "g-alice-big", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const { user: bob } = await upsertGoogleUser({ sub: "g-bob-big", email: "bob@example.com", emailVerified: true, name: "Bob" });
    const aliceSess = await createSession(alice.id);
    const bobSess = await createSession(bob.id);

    // 1. GET /api/assets advertises presigned mode and owner-scoped prefix
    const listRes = await listAssetsRoute(reqWithCookie("http://localhost/api/assets", aliceSess.cookieValue));
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { uploadMode: string; ownerPrefix: string };
    expect(listJson.uploadMode).toBe("presigned");
    expect(listJson.ownerPrefix).toBe(`private-assets/${alice.id}`);

    // 2. Construct a 5.2 MB valid GLB (above Vercel's 4.5 MB function body limit)
    const bigGlb = makeGlbOfSize(5_200_000, 0x33);
    const assetId = assetIdFromHash(createHash("sha256").update(bigGlb).digest("hex"));
    const expectedPath = `private-assets/${alice.id}/${assetId}`;

    // 3. Direct multipart > 4 MB on Vercel with Private Blob is rejected with 413 directing to /api/assets/upload
    const directReject = await directUploadAssetRoute(
      reqWithCookie("http://localhost/api/assets", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-length": String(bigGlb.length) },
      }),
    );
    expect(directReject.status).toBe(413);

    // 4. POST /api/assets/upload issues a narrowly scoped PUT signed payload via real @vercel/blob presignUrl
    const signRes = await presignedUploadRoute(
      reqWithCookie("http://localhost/api/assets/upload", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "blob.generate-presigned-url",
          payload: {
            pathname: expectedPath,
            multipart: true,
            clientPayload: JSON.stringify({
              kind: "model",
              assetId,
              mime: "model/gltf-binary",
              size: bigGlb.length,
            }),
          },
        }),
      }),
    );
    expect(signRes.status).toBe(200);
    const signJson = (await signRes.json()) as {
      type: string;
      presignedUrlPayload: { delegationToken: string; signature: string; params: Record<string, string> };
      validUntil: number;
    };
    expect(signJson.type).toBe("blob.generate-presigned-url");
    expect(signJson.presignedUrlPayload.delegationToken).toBeTruthy();
    expect(signJson.presignedUrlPayload.signature).toBeTruthy();
    expect(signJson.presignedUrlPayload.params["vercel-blob-allowed-content-types"]).toBe("model/gltf-binary");
    expect(signJson.presignedUrlPayload.params["vercel-blob-maximum-size-in-bytes"]).toBe(String(bigGlb.length));
    expect(signJson.presignedUrlPayload.params["vercel-blob-add-random-suffix"]).toBe("false");
    expect(signJson.presignedUrlPayload.params["vercel-blob-allow-overwrite"]).toBe("false");

    // Verify token was narrowly scoped strictly to PUT + exact owner pathname + bounded type/size + short TTL
    expect(mock.issuedTokens).toHaveLength(1);
    expect(mock.issuedTokens[0]).toMatchObject({
      pathname: expectedPath,
      operations: ["put"],
      allowedContentTypes: ["model/gltf-binary"],
      maximumSizeInBytes: bigGlb.length,
    });
    expect(mock.issuedTokens[0].validUntil! - Date.now()).toBeLessThanOrEqual(10 * 60_000);

    // 5. Simulate direct browser upload into Vercel Private Blob (bypassing serverless function body)
    mock.store.set(expectedPath, {
      pathname: expectedPath,
      url: mock.toUrl(expectedPath),
      contentType: "model/gltf-binary",
      bytes: bigGlb,
    });

    // Metadata is NOT visible yet until verified & finalized
    const beforeFinalize = (await (await listAssetsRoute(reqWithCookie("http://localhost/api/assets", aliceSess.cookieValue))).json()) as {
      assets: { id: string }[];
    };
    expect(beforeFinalize.assets.some((a) => a.id === assetId)).toBe(false);

    // 6. POST /api/assets/finalize streams the 5.2 MB object, verifies GLB header + SHA-256 + size, and persists metadata
    const finRes = await finalizeUploadRoute(
      reqWithCookie("http://localhost/api/assets/finalize", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          assetId,
          kind: "model",
          name: "Grand Pelamin 5MB",
          mime: "model/gltf-binary",
          thumb: null,
        }),
      }),
    );
    expect(finRes.status).toBe(200);
    const finJson = (await finRes.json()) as { asset: { id: string; bytes: number; name: string }; existed: boolean };
    expect(finJson.existed).toBe(false);
    expect(finJson.asset).toMatchObject({ id: assetId, bytes: 5_200_000, name: "Grand Pelamin 5MB" });

    // 7. Re-requesting a signed upload for an already-finalized asset is blocked (409) to prevent overwrites
    const overwriteAttempt = await presignedUploadRoute(
      reqWithCookie("http://localhost/api/assets/upload", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "blob.generate-presigned-url",
          payload: {
            pathname: expectedPath,
            clientPayload: JSON.stringify({ kind: "model", assetId, mime: "model/gltf-binary", size: bigGlb.length }),
          },
        }),
      }),
    );
    expect(overwriteAttempt.status).toBe(409);

    // 8. Owner GET /api/assets/[id]/content issues a short-lived 307 private signed GET URL (works > 4.5 MB!)
    const readRes = await getAssetContentRoute(
      reqWithCookie(`http://localhost/api/assets/${assetId}/content`, aliceSess.cookieValue),
      { params: Promise.resolve({ id: assetId }) },
    );
    expect(readRes.status).toBe(307);
    expect(readRes.headers.get("cache-control")).toBe("private, no-store");
    expect(readRes.headers.get("vary")).toBe("Cookie");
    const loc = readRes.headers.get("location") ?? "";
    const parsedLoc = new URL(loc);
    expect(parsedLoc.hostname).toBe(STORE_HOST);
    expect(parsedLoc.pathname).toBe(`/${expectedPath}`);
    expect(parsedLoc.searchParams.get("cache")).toBe("0");
    expect(parsedLoc.searchParams.get("vercel-blob-delegation")).toBeTruthy();
    expect(parsedLoc.searchParams.get("vercel-blob-signature")).toBeTruthy();

    expect(mock.issuedTokens[1]).toMatchObject({
      pathname: expectedPath,
      operations: ["get"],
    });
    expect(mock.issuedTokens[1].validUntil! - Date.now()).toBeLessThanOrEqual(5 * 60_000);

    // 9. Another user (Bob) and unauthenticated callers are blocked and NEVER receive a signed URL
    const tokenCountBefore = mock.issuedTokens.length;
    const bobRead = await getAssetContentRoute(
      reqWithCookie(`http://localhost/api/assets/${assetId}/content`, bobSess.cookieValue),
      { params: Promise.resolve({ id: assetId }) },
    );
    expect(bobRead.status).toBe(404);
    const anonRead = await getAssetContentRoute(
      reqWithCookie(`http://localhost/api/assets/${assetId}/content`, null),
      { params: Promise.resolve({ id: assetId }) },
    );
    expect(anonRead.status).toBe(401);
    expect(mock.issuedTokens.length).toBe(tokenCountBefore);
  });

  it("enforces owner path scope, size caps, and content types on /api/assets/upload", async () => {
    process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = TEST_PRIVATE_TOKEN;
    const mock = createInMemoryPrivateBlobMock();
    setPrivateBlobDriverForTests(mock.driver);

    const { user: alice } = await upsertGoogleUser({ sub: "g-alice-guard", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const { user: bob } = await upsertGoogleUser({ sub: "g-bob-guard", email: "bob@example.com", emailVerified: true, name: "Bob" });
    const aliceSess = await createSession(alice.id);

    const validId = "a-0123456789abcdef";

    // Unauthenticated rejected
    expect(
      (
        await presignedUploadRoute(
          reqWithCookie("http://localhost/api/assets/upload", null, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              type: "blob.generate-presigned-url",
              payload: {
                pathname: `private-assets/${alice.id}/${validId}`,
                clientPayload: JSON.stringify({ kind: "model", assetId: validId, mime: "model/gltf-binary", size: 1024 }),
              },
            }),
          }),
        )
      ).status,
    ).toBe(401);

    // Cross-user pathname rejected with 403
    expect(
      (
        await presignedUploadRoute(
          reqWithCookie("http://localhost/api/assets/upload", aliceSess.cookieValue, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              type: "blob.generate-presigned-url",
              payload: {
                pathname: `private-assets/${bob.id}/${validId}`,
                clientPayload: JSON.stringify({ kind: "model", assetId: validId, mime: "model/gltf-binary", size: 1024 }),
              },
            }),
          }),
        )
      ).status,
    ).toBe(403);

    // Wildcard / path traversal rejected with 403
    expect(
      (
        await presignedUploadRoute(
          reqWithCookie("http://localhost/api/assets/upload", aliceSess.cookieValue, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              type: "blob.generate-presigned-url",
              payload: {
                pathname: `private-assets/${alice.id}/*`,
                clientPayload: JSON.stringify({ kind: "model", assetId: validId, mime: "model/gltf-binary", size: 1024 }),
              },
            }),
          }),
        )
      ).status,
    ).toBe(403);

    // Oversize GLB (> 50 MB) rejected with 413
    expect(
      (
        await presignedUploadRoute(
          reqWithCookie("http://localhost/api/assets/upload", aliceSess.cookieValue, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              type: "blob.generate-presigned-url",
              payload: {
                pathname: `private-assets/${alice.id}/${validId}`,
                clientPayload: JSON.stringify({ kind: "model", assetId: validId, mime: "model/gltf-binary", size: MODEL_MAX_BYTES + 1 }),
              },
            }),
          }),
        )
      ).status,
    ).toBe(413);

    // Oversize photo (> 8 MB) rejected with 413
    expect(
      (
        await presignedUploadRoute(
          reqWithCookie("http://localhost/api/assets/upload", aliceSess.cookieValue, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              type: "blob.generate-presigned-url",
              payload: {
                pathname: `private-assets/${alice.id}/${validId}`,
                clientPayload: JSON.stringify({ kind: "photo", assetId: validId, mime: "image/png", size: PHOTO_MAX_BYTES + 1 }),
              },
            }),
          }),
        )
      ).status,
    ).toBe(413);

    // Disallowed content type rejected with 400
    expect(
      (
        await presignedUploadRoute(
          reqWithCookie("http://localhost/api/assets/upload", aliceSess.cookieValue, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              type: "blob.generate-presigned-url",
              payload: {
                pathname: `private-assets/${alice.id}/${validId}`,
                clientPayload: JSON.stringify({ kind: "model", assetId: validId, mime: "text/html", size: 1024 }),
              },
            }),
          }),
        )
      ).status,
    ).toBe(400);

    expect(mock.issuedTokens).toHaveLength(0);
  });

  it("rejects and deletes unverified objects (non-GLB or hash mismatch) before saving metadata", async () => {
    process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = TEST_PRIVATE_TOKEN;
    const mock = createInMemoryPrivateBlobMock();
    setPrivateBlobDriverForTests(mock.driver);

    const { user: alice } = await upsertGoogleUser({ sub: "g-alice-bad", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const aliceSess = await createSession(alice.id);

    // Case A: Non-GLB bytes uploaded under a matching hash ID
    const fakeBytes = new TextEncoder().encode("<html>not a glb file at all</html>");
    const fakeId = assetIdFromHash(createHash("sha256").update(fakeBytes).digest("hex"));
    const fakePath = `private-assets/${alice.id}/${fakeId}`;
    mock.store.set(fakePath, { pathname: fakePath, url: mock.toUrl(fakePath), contentType: "model/gltf-binary", bytes: fakeBytes });

    const resNonGlb = await finalizeUploadRoute(
      reqWithCookie("http://localhost/api/assets/finalize", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ assetId: fakeId, kind: "model", name: "Fake", mime: "model/gltf-binary" }),
      }),
    );
    expect(resNonGlb.status).toBe(400);
    expect(mock.store.has(fakePath)).toBe(false); // deleted immediately!
    expect(mock.deletedUrls).toContain(mock.toUrl(fakePath));

    // Case B: Valid GLB bytes uploaded under a DIFFERENT asset ID (hash mismatch)
    const realGlb = makeGlbOfSize(1024, 0x55);
    const wrongId = "a-ffffffffffffffff";
    const wrongPath = `private-assets/${alice.id}/${wrongId}`;
    mock.store.set(wrongPath, { pathname: wrongPath, url: mock.toUrl(wrongPath), contentType: "model/gltf-binary", bytes: realGlb });

    const resWrongHash = await finalizeUploadRoute(
      reqWithCookie("http://localhost/api/assets/finalize", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ assetId: wrongId, kind: "model", name: "Tampered", mime: "model/gltf-binary" }),
      }),
    );
    expect(resWrongHash.status).toBe(400);
    expect(mock.store.has(wrongPath)).toBe(false); // deleted immediately!

    // Confirm zero invalid assets were persisted in Alice's library
    const list = (await (await listAssetsRoute(reqWithCookie("http://localhost/api/assets", aliceSess.cookieValue))).json()) as {
      assets: { id: string }[];
    };
    expect(list.assets).toHaveLength(0);
  });

  it("redirects owner Hi3D task model downloads to a scoped private signed GET URL when Private Blob is configured", async () => {
    process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = TEST_PRIVATE_TOKEN;
    process.env.PROTODROP_BOOTSTRAP_ADMIN_EMAIL = "admin@example.com";
    const mock = createInMemoryPrivateBlobMock();
    setPrivateBlobDriverForTests(mock.driver);

    const { user: admin } = await upsertGoogleUser({ sub: "g-adm-hi3d-blob", email: "admin@example.com", emailVerified: true, name: "Admin" });
    const { user: alice } = await upsertGoogleUser({ sub: "g-alice-hi3d-blob", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const { user: bob } = await upsertGoogleUser({ sub: "g-bob-hi3d-blob", email: "bob@example.com", emailVerified: true, name: "Bob" });
    await adjustUserAllowance({ targetUserId: alice.id, actorUserId: admin.id, delta: 100, reason: "Demo budget" });

    const aliceSess = await createSession(alice.id);
    const bobSess = await createSession(bob.id);

    setHi3dToolCallerForTests(async (name) => {
      if (name === "upload_input") return { file_token: "ft_big" };
      if (name === "quote_generation") return { quote_id: "qt_big_glb", quote: { estimated_points: 35 } };
      if (name === "create_generation") return { task_id: "task_big_99999" };
      throw new Error(`unexpected ${name}`);
    });

    await quoteRoute(
      reqWithCookie("http://localhost/api/hi3d/quote", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ references: [{ image: "QUJD", mime: "image/jpeg" }], prompt: "pelamin" }),
      }),
    );
    await generateRoute(
      reqWithCookie("http://localhost/api/hi3d/generate", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ quoteId: "qt_big_glb", confirmed: true }),
      }),
    );

    // Pre-populate shrunk > 4.5 MB model in Alice's private Hi3D blob path
    const hi3dPath = `hi3d-models/${alice.id}/task_big_99999.glb`;
    await savePrivateFile(alice.id, hi3dPath, makeGlbOfSize(5_000_000, 0x44), "model/gltf-binary");

    // Bob is forbidden (403)
    const bobRes = await getTaskModelRoute(
      reqWithCookie("http://localhost/api/hi3d/task/task_big_99999/model", bobSess.cookieValue),
      { params: Promise.resolve({ id: "task_big_99999" }) },
    );
    expect(bobRes.status).toBe(403);

    // Alice gets a 307 redirect to a narrowly scoped private signed GET URL
    const aliceRes = await getTaskModelRoute(
      reqWithCookie("http://localhost/api/hi3d/task/task_big_99999/model", aliceSess.cookieValue),
      { params: Promise.resolve({ id: "task_big_99999" }) },
    );
    expect(aliceRes.status).toBe(307);
    expect(aliceRes.headers.get("cache-control")).toBe("private, no-store");
    expect(aliceRes.headers.get("vary")).toBe("Cookie");
    const loc = new URL(aliceRes.headers.get("location") ?? "");
    expect(loc.hostname).toBe(STORE_HOST);
    expect(loc.pathname).toBe(`/${hi3dPath}`);
    expect(loc.searchParams.get("vercel-blob-signature")).toBeTruthy();
  });

  it("retains the simple local direct multipart upload and binary stream download path when Private Blob is unset", async () => {
    // PRIVATE_BLOB_READ_WRITE_TOKEN intentionally unset
    const { user: alice } = await upsertGoogleUser({ sub: "g-alice-local", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const aliceSess = await createSession(alice.id);

    const listRes = await listAssetsRoute(reqWithCookie("http://localhost/api/assets", aliceSess.cookieValue));
    const listJson = (await listRes.json()) as { uploadMode: string };
    expect(listJson.uploadMode).toBe("direct");

    const bigLocalGlb = makeGlbOfSize(5_000_000, 0x19);
    const form = new FormData();
    form.set("file", new File([Buffer.from(bigLocalGlb)], "local-hall.glb", { type: "model/gltf-binary" }));
    form.set("kind", "model");
    form.set("name", "Local Hall 5MB");

    const upRes = await directUploadAssetRoute(
      reqWithCookie("http://localhost/api/assets", aliceSess.cookieValue, { method: "POST", body: form }),
    );
    expect(upRes.status).toBe(200);
    const { asset } = (await upRes.json()) as { asset: { id: string; bytes: number } };
    expect(asset.bytes).toBe(5_000_000);

    const dlRes = await getAssetContentRoute(
      reqWithCookie(`http://localhost/api/assets/${asset.id}/content`, aliceSess.cookieValue),
      { params: Promise.resolve({ id: asset.id }) },
    );
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get("content-type")).toBe("model/gltf-binary");
    expect(dlRes.headers.get("cache-control")).toBe("private, no-store");
    const dlBytes = new Uint8Array(await dlRes.arrayBuffer());
    expect(dlBytes.length).toBe(5_000_000);
  });

  it("signs allowOverwrite:false so a pre-finalize credential cannot replace verified bytes, and supports finalize retry after upload", async () => {
    process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = TEST_PRIVATE_TOKEN;
    const mock = createInMemoryPrivateBlobMock();
    let failGetOnce = false;
    const baseGet = mock.driver.get!;
    mock.driver.get = (async (...args: Parameters<PrivateBlobDriver["get"]>) => {
      if (failGetOnce) {
        failGetOnce = false;
        throw new Error("Transient Blob service 503");
      }
      return baseGet(...args);
    }) as PrivateBlobDriver["get"];
    setPrivateBlobDriverForTests(mock.driver);

    const { user: alice } = await upsertGoogleUser({ sub: "g-alice-no-overwrite", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const aliceSess = await createSession(alice.id);

    const validGlb = makeGlbOfSize(5_100_000, 0x77);
    const assetId = assetIdFromHash(createHash("sha256").update(validGlb).digest("hex"));
    const pathname = `private-assets/${alice.id}/${assetId}`;

    const requestCred = () =>
      presignedUploadRoute(
        reqWithCookie("http://localhost/api/assets/upload", aliceSess.cookieValue, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            type: "blob.generate-presigned-url",
            payload: {
              pathname,
              clientPayload: JSON.stringify({ kind: "model", assetId, mime: "model/gltf-binary", size: validGlb.length }),
            },
          }),
        }),
      );

    // 1. Two pre-finalize credentials issued before upload lands (e.g., two racing tabs)
    const [rCred1, rCred2] = await Promise.all([requestCred(), requestCred()]);
    expect(rCred1.status).toBe(200);
    expect(rCred2.status).toBe(200);
    const cred1 = (await rCred1.json()) as { presignedUrlPayload: { params: Record<string, string> } };
    const cred2 = (await rCred2.json()) as { presignedUrlPayload: { params: Record<string, string> } };
    expect(cred1.presignedUrlPayload.params["vercel-blob-allow-overwrite"]).toBe("false");
    expect(cred2.presignedUrlPayload.params["vercel-blob-allow-overwrite"]).toBe("false");

    // 2. First upload succeeds into Private Blob
    const put1 = mock.putWithPresignedPayload(pathname, cred1.presignedUrlPayload, validGlb, "model/gltf-binary");
    expect(put1).toEqual({ ok: true });

    // 3. Re-requesting an upload credential while unfinalized blob exists returns 409 upload_exists_unfinalized
    const dupCred = await requestCred();
    expect(dupCred.status).toBe(409);
    expect(await dupCred.json()).toMatchObject({ error: "upload_exists_unfinalized" });

    // 4. First finalize fails transiently (503) — MUST NOT delete the uploaded blob
    failGetOnce = true;
    const finFail = await finalizeUploadRoute(
      reqWithCookie("http://localhost/api/assets/finalize", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ assetId, kind: "model", name: "Arch 5MB", mime: "model/gltf-binary" }),
      }),
    );
    expect(finFail.status).toBe(503);
    expect(mock.store.has(pathname)).toBe(true);

    // 5. Retrying finalize after the successful upload verifies the existing blob and saves metadata
    const finRetry = await finalizeUploadRoute(
      reqWithCookie("http://localhost/api/assets/finalize", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ assetId, kind: "model", name: "Arch 5MB", mime: "model/gltf-binary" }),
      }),
    );
    expect(finRetry.status).toBe(200);
    expect(await finRetry.json()).toMatchObject({ existed: false, asset: { id: assetId, bytes: 5_100_000 } });

    // 6. Replaying the still-unexpired pre-finalize cred2 CANNOT overwrite the verified bytes!
    const poisonedBytes = makeGlbOfSize(5_100_000, 0x99);
    const overwriteAttempt = mock.putWithPresignedPayload(pathname, cred2.presignedUrlPayload, poisonedBytes, "model/gltf-binary");
    expect(overwriteAttempt).toMatchObject({ ok: false, status: 409 });
    expect(mock.store.get(pathname)!.bytes[12]).toBe(0x77); // verified bytes completely intact

    // 7. Retrying finalize again after commit is idempotent (returns existed: true)
    const finIdempotent = await finalizeUploadRoute(
      reqWithCookie("http://localhost/api/assets/finalize", aliceSess.cookieValue, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ assetId, kind: "model", name: "Arch 5MB", mime: "model/gltf-binary" }),
      }),
    );
    expect(finIdempotent.status).toBe(200);
    expect(await finIdempotent.json()).toMatchObject({ existed: true, asset: { id: assetId } });
  });

  it("browser uploadPrivateAssetBlob recovers via finalize retry after a prior upload succeeded (and cleans up stale corrupt blobs)", async () => {
    process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = TEST_PRIVATE_TOKEN;
    const mock = createInMemoryPrivateBlobMock();
    setPrivateBlobDriverForTests(mock.driver);
    clearAssetClientState();
    uploadPresignedMock.mockReset();

    const { user: alice } = await upsertGoogleUser({ sub: "g-alice-client-retry", email: "alice@example.com", emailVerified: true, name: "Alice" });
    const aliceSess = await createSession(alice.id);

    const glb = makeGlbOfSize(64 * 1024, 0x42);
    const assetId = assetIdFromHash(createHash("sha256").update(glb).digest("hex"));
    const pathname = `private-assets/${alice.id}/${assetId}`;

    // Pre-seed the Private Blob as if the previous browser attempt uploaded the GLB, then died before finalize
    mock.store.set(pathname, { pathname, url: mock.toUrl(pathname), contentType: "model/gltf-binary", bytes: glb });

    let transientFinalizeFailures = 1;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "/api/models") return new Response(JSON.stringify({ models: [] }), { status: 200 });
      if (url === "/api/assets") {
        return listAssetsRoute(reqWithCookie("http://localhost/api/assets", aliceSess.cookieValue));
      }
      if (url === "/api/assets/finalize") {
        if (transientFinalizeFailures > 0) {
          transientFinalizeFailures--;
          return new Response(JSON.stringify({ error: "temporary_error", message: "Transient 503" }), { status: 503 });
        }
        return finalizeUploadRoute(
          reqWithCookie("http://localhost/api/assets/finalize", aliceSess.cookieValue, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: typeof init?.body === "string" ? init.body : "",
          }),
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    // Simulate uploadPresigned hitting 409 upload_exists_unfinalized from /api/assets/upload
    uploadPresignedMock.mockRejectedValueOnce(new Error("Failed to retrieve the presigned URL"));

    try {
      const recovered = await uploadPrivateAssetBlob({
        kind: "model",
        name: "Recovered Model",
        fileName: "recovered.glb",
        mime: "model/gltf-binary",
        thumb: null,
        blob: new Blob([Buffer.from(glb)], { type: "model/gltf-binary" }),
        bytes: glb,
      });
      expect(recovered.existed).toBe(false);
      expect(recovered.asset).toMatchObject({ id: assetId, name: "Recovered Model", bytes: glb.length });
      expect(transientFinalizeFailures).toBe(0); // automatically retried transient 503 finalize!

      // Now test Case B: stale CORRUPT unfinalized blob occupies pathname -> finalize deletes it (400) -> client retries upload once and succeeds
      const glb2 = makeGlbOfSize(48 * 1024, 0x51);
      const assetId2 = assetIdFromHash(createHash("sha256").update(glb2).digest("hex"));
      const pathname2 = `private-assets/${alice.id}/${assetId2}`;
      mock.store.set(pathname2, {
        pathname: pathname2,
        url: mock.toUrl(pathname2),
        contentType: "model/gltf-binary",
        bytes: new TextEncoder().encode("corrupt partial upload"),
      });

      uploadPresignedMock
        .mockRejectedValueOnce(new Error("Failed to retrieve the presigned URL")) // first attempt hits 409 upload_exists_unfinalized
        .mockImplementationOnce(async (p: string) => {
          // second attempt succeeds now that finalize deleted the corrupt object
          expect(mock.store.has(p)).toBe(false);
          mock.store.set(p, { pathname: p, url: mock.toUrl(p), contentType: "model/gltf-binary", bytes: glb2 });
          return { url: mock.toUrl(p), pathname: p };
        });

      const cleaned = await uploadPrivateAssetBlob({
        kind: "model",
        name: "Cleaned Model",
        fileName: "cleaned.glb",
        mime: "model/gltf-binary",
        thumb: null,
        blob: new Blob([Buffer.from(glb2)], { type: "model/gltf-binary" }),
        bytes: glb2,
      });
      expect(cleaned.existed).toBe(false);
      expect(cleaned.asset).toMatchObject({ id: assetId2, name: "Cleaned Model", bytes: glb2.length });
    } finally {
      fetchSpy.mockRestore();
      clearAssetClientState();
    }
  });
});
