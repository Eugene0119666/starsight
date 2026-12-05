"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { CheckCircle2, TriangleAlert } from "lucide-react";
import { modelSizeLabel, type ModelSize } from "@/lib/model-size";
import type { Item, Placement, Space } from "@/lib/types";

const ItemScene = dynamic(() => import("@/components/ItemScene"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-muted">Loading model…</div>,
});

/**
 * The vendor's check of a Hi3D model: the model on its own, scaled by the measured height, inside an outline of the
 * typed size, and the size test (width and depth within 10%).
 */
export function ModelCheck({ item }: { item: Item }) {
  const [size, setSize] = useState<ModelSize | null>(null);
  const [error, setError] = useState<string | null>(null);
  const big = Math.max(item.widthCm, item.depthCm);
  const space = useMemo<Space>(() => ({ kind: "room", widthCm: big * 1.4, depthCm: big * 1.4, heightCm: item.heightCm * 1.3 }), [big, item.heightCm]);
  const placements = useMemo<Placement[]>(() => [{ id: "preview", itemId: item.id, qty: 1, xCm: 0, zCm: 0, rotationDeg: 0, tint: null }], [item.id]);
  const items = useMemo(() => [item], [item]);

  return (
    <div className="mt-6 border-t border-line pt-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">3D model check</h2>
        <span className="text-xs text-muted">Drag to turn it</span>
      </div>
      <div className="mt-3 h-[280px] overflow-hidden rounded-2xl border border-line">
        <ItemScene
          bare
          space={space}
          placements={placements}
          items={items}
          selectedId="preview"
          onModelSize={(_, s, err) => {
            setSize(s);
            setError(s ? null : (err ?? "Could not load the model."));
          }}
        />
      </div>
      <p className="mt-2 text-xs text-muted">The outline is the size typed above. The model is scaled to the measured height and keeps its own proportions.</p>
      {size && (
        <p className={`mt-2 flex items-start gap-1.5 text-sm ${size.withinTolerance ? "text-emerald-300" : "text-amber-300"}`}>
          {size.withinTolerance ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />}
          <span>
            {modelSizeLabel(size)}
            {!size.withinTolerance && " Check the measurements, or mark it as needing a new model."}
          </span>
        </p>
      )}
      {error && (
        <p className="mt-2 flex items-start gap-1.5 text-sm text-red-300">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {item.modelUrl} could not be loaded: {error} Check the file is in public/models.
        </p>
      )}
    </div>
  );
}
