import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Planner and client screens never name the AI or 3D providers (Eugene, 6 Dec 2026). The admin console and the
 * privacy and terms pages may: an admin connects the 3D provider by name, and the policies list who gets the data.
 */
const ROOTS = ["components", "app/(workspace)", "app/e", "app/login", "app/welcome"];
const ALLOWED = /^components\/(Admin|Hi3dConnect)/;
const NAMES = /\bClaude\b|\bAnthropic\b|Hi3D/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The source without comments and import lines, which planners never see. */
const shown = (source: string) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|import\s)/.test(line))
    .map((line) => line.replace(/\s\/\/\s.*$/, ""))
    .join("\n");

describe("planner and client wording", () => {
  it("does not name the AI or 3D providers", () => {
    const hits = ROOTS.flatMap((root) => files(root))
      .filter((path) => !ALLOWED.test(path))
      .flatMap((path) =>
        shown(readFileSync(path, "utf8"))
          .split("\n")
          .filter((line) => NAMES.test(line))
          .map((line) => `${path}: ${line.trim().slice(0, 120)}`),
      );
    expect(hits).toEqual([]);
  });
});
