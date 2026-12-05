// Renders the Overview's example hall (lib/showcase.ts) to public/showcase/overview-hall.webp, from the live scene.
//
//   PD_SESSION=<pd_session cookie of a planner> node scripts/render-showcase.mjs [http://localhost:3000]
//
// Needs Playwright with Chromium (npm i -D playwright && npx playwright install chromium) and a running app.
// The still is 1600 × 1100 (an 800 × 550 hero at 2×), matching SHOWCASE_POSTER.
import { chromium } from "playwright";
import sharp from "sharp";
import path from "node:path";

const base = process.argv[2] ?? "http://localhost:3000";
const cookie = process.env.PD_SESSION;
if (!cookie) throw new Error("Set PD_SESSION to a planner's pd_session cookie.");
const out = path.join(process.cwd(), "public/showcase/overview-hall.webp");

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await ctx.addCookies([{ name: "pd_session", value: cookie, url: base }]);
const page = await ctx.newPage();
await page.goto(base + "/", { waitUntil: "networkidle", timeout: 90_000 });
const button = page.getByRole("button", { name: "Rotate in 3D" });
await button.waitFor({ timeout: 60_000 });
// a fixed 800 × 550 hero, so the still has a known shape
await page.evaluate(() => {
  const hero = document.querySelector("[data-showcase]");
  hero.id = "showcase";
  Object.assign(hero.style, { position: "fixed", left: "0", top: "0", width: "800px", height: "550px", minHeight: "0", zIndex: "9999" });
});
await button.click();
await page.getByText("Drag to look around").waitFor({ timeout: 120_000 });
await page.waitForTimeout(3000);
// only the 3D: hide the still, the buttons and the labels
await page.evaluate(() => {
  for (const el of document.querySelectorAll("#showcase > *")) if (!el.querySelector("canvas")) el.style.visibility = "hidden";
});
const png = await page.locator("#showcase").screenshot();
await sharp(png).webp({ quality: 80 }).toFile(out);
console.log("Wrote", out);
await browser.close();
