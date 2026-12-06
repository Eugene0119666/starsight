/** Saving and copying captured 3D views in the browser. */

/** "Nurul & Hakim", 2, "jpg" → "nurul-hakim-view-2.jpg". */
export function viewFileName(couple: string, n: number, ext: "jpg" | "png"): string {
  const base = couple.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "event";
  return `${base}-view-${n}.${ext}`;
}

/** Starts a download of a data URL (or any same-origin URL) under the given file name. */
export function downloadUrl(url: string, fileName: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** A data URL drawn again as PNG, because browsers only take PNG images on the clipboard. */
async function asPngBlob(dataUrl: string): Promise<Blob> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(img, 0, 0);
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no blob"))), "image/png"));
}

export type CopyResult = "copied" | "unsupported" | "failed";

/** Copies an image to the clipboard, ready to paste into WhatsApp Web or an email. */
export async function copyImage(dataUrl: string): Promise<CopyResult> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return "unsupported";
  try {
    // passing the promise keeps Safari's user-gesture check happy while the PNG is drawn
    await navigator.clipboard.write([new ClipboardItem({ "image/png": asPngBlob(dataUrl) })]);
    return "copied";
  } catch {
    return "failed";
  }
}
