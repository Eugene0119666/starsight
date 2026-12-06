import type { Item } from "./types";

/**
 * The asset library: photos and 3D models added once and picked again for any item or event, so nothing has to be
 * uploaded twice. Rules and references only, so they can be tested and used on the server; the browser store is in
 * lib/asset-store.ts.
 *
 * An item points at a model in one of two ways:
 *   "/models/pelamin-set.glb"  a file shipped in public/models (built in)
 *   "asset:a-0123456789abcdef" a file the planner uploaded, kept in this browser (IndexedDB)
 * The id is the start of the file's SHA-256, so the same file added twice is one asset.
 */

export type AssetKind = "photo" | "model";

export interface Asset {
  /** "a-" + 16 hex for an upload; the file's path for a built-in model. */
  id: string;
  kind: AssetKind;
  name: string;
  mime: string;
  bytes: number;
  createdAt: number;
  /** Small preview (data URL): the photo itself, or a rendered view of the model. */
  thumb: string | null;
  /** Shipped with the app in public/models: cannot be renamed or deleted here. */
  builtIn: boolean;
  /** Browser only: also saved in the studio library (lib/library.ts), so a laptop that lacks it fetches it from there. */
  synced?: boolean;
  /** Price recorded when a GLB is added as a venue. */
  venuePriceSen?: number;
}

export const ASSET_ID_RE = /^a-[0-9a-f]{16}$/;
export const MODEL_PATH_RE = /^\/models\/[\w.-]+\.glb$/;
const REF = "asset:";

/** Photos: same types as before, read up to 8 MB, then resized to 900 px before saving. */
export const PHOTO_TYPE_RE = /^image\/(png|jpe?g|webp)$/;
export const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
/** Models: a raw Hi3D GLB is 40-47 MB; shrunk ones are 1-3 MB. Above the warning size, phones may struggle. */
export const MODEL_MAX_BYTES = 50 * 1024 * 1024;
export const MODEL_WARN_BYTES = 8 * 1024 * 1024;
export const NAME_MAX = 60;

export const assetIdFromHash = (sha256Hex: string) => `a-${sha256Hex.slice(0, 16).toLowerCase()}`;
export const assetRef = (id: string) => `${REF}${id}`;

/** The uploaded asset an item's model points at, or null for a built-in path or nothing. */
export function assetIdOf(ref: string | null | undefined): string | null {
  if (!ref || !ref.startsWith(REF)) return null;
  const id = ref.slice(REF.length);
  return ASSET_ID_RE.test(id) ? id : null;
}

/**
 * The ready-made preview of a built-in model (public/thumbs/<name>.webp, drawn by scripts/render-thumbs.mjs), or null
 * for an uploaded model or none. Every file in public/models has one (tests/model-thumbs.test.ts).
 */
export const builtInThumbUrl = (ref: string | null | undefined): string | null =>
  ref && MODEL_PATH_RE.test(ref) ? ref.replace(/^\/models\//, "/thumbs/").replace(/\.glb$/, ".webp") : null;

/** A model reference an item may hold: a built-in file or an uploaded asset. */
export const isModelRef = (ref: string) => MODEL_PATH_RE.test(ref) || assetIdOf(ref) !== null;

/** What an item stores when the planner picks this model. */
export const modelRefOf = (a: Pick<Asset, "id" | "builtIn">) => (a.builtIn ? a.id : assetRef(a.id));

/** Which kind of asset a file is, or why it cannot be added. */
export function uploadKind(file: { name: string; type: string; size: number }): { kind: AssetKind } | { error: string } {
  if (PHOTO_TYPE_RE.test(file.type)) {
    return file.size > PHOTO_MAX_BYTES ? { error: "Photos must be 8 MB or smaller." } : { kind: "photo" };
  }
  if (/\.glb$/i.test(file.name) || file.type === "model/gltf-binary") {
    if (file.size > MODEL_MAX_BYTES) return { error: "3D models must be 50 MB or smaller. Shrink it first (npm run shrink-model)." };
    return { kind: "model" };
  }
  return { error: "Use a PNG, JPG or WebP photo, or a GLB 3D model." };
}

/** A binary glTF file starts with the bytes "glTF". */
export const isGlb = (b: Uint8Array) => b.length >= 12 && b[0] === 0x67 && b[1] === 0x6c && b[2] === 0x54 && b[3] === 0x46;

/** A readable name from a file name: "floral-arch_v2.glb" → "Floral arch v2". */
export function nameFromFile(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  const name = base ? base[0].toUpperCase() + base.slice(1) : "Untitled";
  return name.slice(0, NAME_MAX);
}

export function cleanName(name: string): string | null {
  const n = name.replace(/\s+/g, " ").trim();
  return n && n.length <= NAME_MAX ? n : null;
}

/** Items whose 3D model is this asset. */
export const itemsUsingModel = (asset: Pick<Asset, "id" | "builtIn">, items: Item[]) => items.filter((i) => i.modelUrl === modelRefOf(asset));

/** Uploaded models these items use, once each. */
export function modelAssetIds(items: Pick<Item, "modelUrl">[]): string[] {
  return [...new Set(items.map((i) => assetIdOf(i.modelUrl)).filter((id): id is string => id !== null))];
}

/** Where the client page loads a model from: the planner's uploads are copied to the app server with the proposal. */
export const sharedModelPath = (slug: string, ref: string) => {
  const id = assetIdOf(ref);
  return id ? `/api/share/${encodeURIComponent(slug)}/models/${id}` : ref;
};

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Venue copies saved by early test builds, named after the AI provider ("Venue (Claude vision): …", "… (Hi3D)"). */
const OLD_VENUE_PREFIX = /^Venue \(Claude vision\)(?: v\d+)?: /;
const OLD_PROVIDER_SUFFIX = / \(Hi3[Dd]\)$/;

/**
 * Tidy the asset list for planner screens: unused venue copies from early test builds are left out, and the ones an
 * event or item still uses lose the provider name. Stored rows are not changed.
 */
export function tidyAssets(assets: Asset[], usedRefs: Set<string>): Asset[] {
  return assets
    .filter((a) => a.kind !== "model" || !OLD_VENUE_PREFIX.test(a.name) || usedRefs.has(modelRefOf(a)))
    .map((a) => (a.kind === "model" && (OLD_VENUE_PREFIX.test(a.name) || OLD_PROVIDER_SUFFIX.test(a.name)) ? { ...a, name: a.name.replace(OLD_VENUE_PREFIX, "").replace(OLD_PROVIDER_SUFFIX, "") } : a));
}
