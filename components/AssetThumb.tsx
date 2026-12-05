"use client";

import { useEffect, useState } from "react";
import { Box, ImageIcon } from "lucide-react";
import { builtInThumb } from "@/lib/asset-store";
import type { Asset } from "@/lib/assets";

/** An asset's preview: the photo, the saved picture of a model, or a picture of a built-in model drawn on first view. */
export function AssetThumb({ asset, className = "h-16 w-16" }: { asset: Asset; className?: string }) {
  const [drawn, setDrawn] = useState<string | null>(null);
  useEffect(() => {
    if (asset.thumb || !asset.builtIn) return;
    let live = true;
    void builtInThumb(asset).then((t) => live && setDrawn(t));
    return () => {
      live = false;
    };
  }, [asset]);
  const src = asset.thumb ?? drawn;
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={asset.name} className={`${className} shrink-0 rounded-lg border border-line bg-[#f3efe7] object-cover`} />;
  }
  const Icon = asset.kind === "model" ? Box : ImageIcon;
  return (
    <span className={`${className} flex shrink-0 items-center justify-center rounded-lg border border-line bg-sage-tint text-muted`}>
      <Icon className="h-5 w-5" />
    </span>
  );
}
