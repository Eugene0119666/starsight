import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)),
    },
  },
  // no database or Blob in tests: local/memory store, as on a laptop demo
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    env: {
      DATABASE_URL: "",
      BLOB_READ_WRITE_TOKEN: "",
      PRIVATE_BLOB_READ_WRITE_TOKEN: "",
      SESSION_SECRET: "test-session-secret-0123456789abcdef",
      HI3D_SECRET: "test-hi3d-secret-0123456789abcdef",
      HI3D_DATA_DIR: join(tmpdir(), `protodrop-test-${process.pid}`),
    },
  },
});
