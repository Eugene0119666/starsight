import { Package } from "lucide-react";
import { builtInThumbUrl } from "@/lib/assets";
import type { Item } from "@/lib/types";

/** Vendor photo, else the ready-made preview of its built-in model, else a colour block from the item's colours. */
export function ItemThumb({ item, className = "h-12 w-12" }: { item: Pick<Item, "photo" | "colours" | "name"> & { modelUrl?: string | null }; className?: string }) {
  if (item.photo) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={item.photo} alt={item.name} className={`${className} shrink-0 rounded-lg border border-line object-cover`} />;
  }
  const preview = builtInThumbUrl(item.modelUrl);
  if (preview) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={preview} alt={item.name} loading="lazy" className={`${className} shrink-0 rounded-lg border border-line bg-[#f3efe7] object-contain`} />;
  }
  const [a = "#2e2c28", b = a] = item.colours;
  return (
    <span className={`${className} flex shrink-0 items-center justify-center rounded-lg border border-line`} style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>
      <Package className="h-4 w-4 text-canvas/70" />
    </span>
  );
}

export const ITEM_STATUS: Record<Item["status"], { label: string; tone: string }> = {
  approved: { label: "Approved", tone: "text-emerald-300" },
  review: { label: "Waiting for review", tone: "text-amber-300" },
  "needs-model": { label: "Needs a new model", tone: "text-amber-300" },
  rejected: { label: "Rejected", tone: "text-red-300" },
};

export const sizeText = (i: Pick<Item, "widthCm" | "depthCm" | "heightCm">) => `${i.widthCm} × ${i.depthCm} × ${i.heightCm} cm`;
