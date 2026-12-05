/**
 * Pick reference frames from a short video of an item, for Hi3D (from Jinyang's scene editor). The video is split
 * into one stretch per free slot; in each stretch four moments are scored on a 64 × 48 copy for sharpness (edge
 * energy) and exposure, and the best one is kept, preferring frames that look different from those already picked
 * (front, back and sides rather than four fronts). The picked frames are then captured at up to 1600 px.
 *
 * The scoring is pure and tested; the capture functions at the end need a browser.
 */

export interface FrameScore {
  time: number;
  quality: number;
  /** Mean colour of each cell of a 4 × 4 grid, RGB 0..1: 48 numbers to tell views apart. */
  signature: Float32Array;
}

/** Where in each stretch to look, as fractions of the stretch. */
const SAMPLES = [0.24, 0.44, 0.64, 0.84];
export const METRIC_W = 64;
export const METRIC_H = 48;
/** Longest side of a captured frame. */
export const FRAME_MAX_PX = 1600;

/** The moments to score: SAMPLES within each of `slots` equal stretches, kept just before the end. */
export function frameTimes(duration: number, slots: number): number[][] {
  return Array.from({ length: slots }, (_, i) => SAMPLES.map((f) => Math.min(duration - 0.025, (duration * (i + f)) / slots)));
}

/**
 * Sharpness × (share of well-exposed pixels)², from RGBA pixels. Sharpness is the root mean square of a Laplacian on
 * brightness, so a blurred or flat frame scores low, and a dark or blown-out one scores lower still.
 */
export function frameMetrics(rgba: ArrayLike<number>, w: number, h: number): { quality: number; signature: Float32Array } {
  const gray = new Float32Array(w * h);
  const signature = new Float32Array(48);
  let exposed = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const i = p * 4;
      const l = (rgba[i] * 0.2126 + rgba[i + 1] * 0.7152 + rgba[i + 2] * 0.0722) / 255;
      gray[p] = l;
      if (l > 0.045 && l < 0.97) exposed++;
      const cell = 3 * (Math.floor((y * 4) / h) * 4 + Math.floor((x * 4) / w));
      for (let k = 0; k < 3; k++) signature[cell + k] += rgba[i + k] / ((255 * w * h) / 16);
    }
  let edge = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      edge += (4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w]) ** 2;
    }
  return { quality: Math.sqrt(edge / ((w - 2) * (h - 2))) * (exposed / (w * h)) ** 2, signature };
}

const distance = (a: Float32Array, b: Float32Array) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;

/** One frame per stretch: 78% its sharpness against the stretch's best, 22% how different it is from those picked. */
export function chooseFrames(buckets: FrameScore[][]): FrameScore[] {
  const chosen: FrameScore[] = [];
  for (const bucket of buckets) {
    const top = Math.max(0.001, ...bucket.map((f) => f.quality));
    const rating = (f: FrameScore) => 0.78 * (f.quality / top) + 0.22 * Math.min(1, chosen.length ? Math.min(...chosen.map((c) => distance(f.signature, c.signature))) * 5 : 0);
    const best = bucket.reduce<FrameScore | null>((pick, f) => (!pick || rating(f) > rating(pick) ? f : pick), null);
    if (best) chosen.push(best);
  }
  return chosen;
}

/* ───────── browser ───────── */

/** Wait for a media event, or fail after 8 s (some videos never finish seeking). */
function waitFor(media: HTMLVideoElement, event: "loadeddata" | "seeked", ready?: () => boolean): Promise<void> {
  if (ready?.()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = (err?: Error) => {
      clearTimeout(timer);
      media.removeEventListener(event, ok);
      media.removeEventListener("error", bad);
      if (err) reject(err);
      else resolve();
    };
    const ok = () => done();
    const bad = () => done(new Error("This browser cannot read the video. Try an MP4 (H.264)."));
    const timer = setTimeout(() => done(new Error("Reading the video took too long. Try a shorter MP4.")), 8000);
    media.addEventListener(event, ok, { once: true });
    media.addEventListener("error", bad, { once: true });
  });
}

/** The frame on screen in a video element, as a JPEG data URL at up to 1600 px. */
export function captureFrame(video: HTMLVideoElement): string {
  const k = Math.min(1, FRAME_MAX_PX / Math.max(video.videoWidth, video.videoHeight));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(video.videoWidth * k));
  c.height = Math.max(1, Math.round(video.videoHeight * k));
  c.getContext("2d")!.drawImage(video, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.9);
}

/** Suggest `slots` frames from a video (an object URL), as JPEG data URLs with their times. */
export async function suggestFrames(src: string, slots: number, stale: () => boolean = () => false): Promise<{ dataUrl: string; time: number }[]> {
  const v = document.createElement("video");
  v.preload = "auto";
  v.muted = true;
  v.playsInline = true;
  try {
    const loaded = waitFor(v, "loadeddata", () => v.readyState >= 2);
    v.src = src;
    await loaded;
    if (!Number.isFinite(v.duration) || v.duration < 0.4) throw new Error("Use a video at least half a second long.");
    const canvas = document.createElement("canvas");
    canvas.width = METRIC_W;
    canvas.height = METRIC_H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const seek = async (t: number) => {
      if (Math.abs(v.currentTime - t) < 0.001 && !v.seeking) return;
      const ready = waitFor(v, "seeked");
      v.currentTime = t;
      await ready;
    };
    const buckets: FrameScore[][] = [];
    for (const times of frameTimes(v.duration, slots)) {
      const bucket: FrameScore[] = [];
      for (const time of times) {
        if (stale()) return [];
        await seek(time);
        ctx.drawImage(v, 0, 0, METRIC_W, METRIC_H);
        bucket.push({ time, ...frameMetrics(ctx.getImageData(0, 0, METRIC_W, METRIC_H).data, METRIC_W, METRIC_H) });
      }
      buckets.push(bucket);
    }
    const out: { dataUrl: string; time: number }[] = [];
    for (const f of chooseFrames(buckets)) {
      if (stale()) return [];
      await seek(f.time);
      out.push({ dataUrl: captureFrame(v), time: f.time });
    }
    return out;
  } finally {
    v.removeAttribute("src");
    v.load();
  }
}
