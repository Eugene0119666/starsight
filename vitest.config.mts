import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./", import.meta.url)) } },
  // no database or Blob in tests: the memory store, as on a laptop demo
  test: { include: ["tests/**/*.test.ts"], environment: "node", env: { DATABASE_URL: "", BLOB_READ_WRITE_TOKEN: "", HI3D_DATA_DIR: join(tmpdir(), `protodrop-test-${process.pid}`) } },
});
