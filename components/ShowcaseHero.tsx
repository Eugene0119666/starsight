"use client";

import Image from "next/image";
import dynamic from "next/dynamic";
import { useCallback, useRef, useState } from "react";
import { ArrowDownRight, Loader2, Rotate3d } from "lucide-react";
import { SHOWCASE_ITEMS, SHOWCASE_PLACEMENTS, SHOWCASE_POSE, SHOWCASE_POSTER, SHOWCASE_SPACE } from "@/lib/showcase";

const ItemScene = dynamic(() => import("@/components/ItemScene"), { ssr: false });

/**
 * The Overview's example: a still of the decorated hall first (light and quick on phones), and the same scene in live
 * 3D once the planner asks for it. The live view fades in when its models have loaded, so the still never flashes away.
 */
export function ShowcaseHero() {
  const [live, setLive] = useState(false);
  const [ready, setReady] = useState(false);
  const loaded = useRef(new Set<string>());
  const onModelSize = useCallback((itemId: string) => {
    loaded.current.add(itemId);
    if (loaded.current.size >= SHOWCASE_ITEMS.length) setReady(true);
  }, []);
  const start = () => {
    setLive(true);
    // a slow phone still gets the live view, even if one model is late
    window.setTimeout(() => setReady(true), 12000);
  };

  return (
    <div data-showcase className="relative min-h-[300px] overflow-hidden border-t border-line bg-[#1e1d1a] sm:min-h-[380px] lg:min-h-[460px] lg:border-l lg:border-t-0">
      <Image
        src={SHOWCASE_POSTER.src}
        alt="Example: a community hall in 3D, dressed for a wedding with a pelamin, balloon columns, aisle lights and round guest tables"
        width={SHOWCASE_POSTER.width}
        height={SHOWCASE_POSTER.height}
        sizes="(min-width: 1024px) 720px, 100vw"
        loading="eager"
        fetchPriority="high"
        className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ${live && ready ? "opacity-0" : "opacity-100"}`}
      />
      {live && (
        <div className={`absolute inset-0 transition-opacity duration-700 ${ready ? "opacity-100" : "opacity-0"}`}>
          <ItemScene space={SHOWCASE_SPACE} placements={SHOWCASE_PLACEMENTS} items={SHOWCASE_ITEMS} pose={SHOWCASE_POSE} guides={false} onModelSize={onModelSize} />
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/35 to-transparent" />
      {live && ready ? (
        <div className="pointer-events-none absolute right-3 top-3 rounded-lg bg-canvas/85 px-2.5 py-1.5 text-xs text-ink backdrop-blur">Drag to look around</div>
      ) : (
        <button
          type="button"
          onClick={start}
          disabled={live}
          className="absolute right-3 top-3 flex items-center gap-1.5 rounded-lg bg-canvas/85 px-3 py-1.5 text-xs font-semibold text-ink backdrop-blur transition hover:bg-canvas disabled:cursor-wait"
        >
          {live ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Rotate3d className="h-3.5 w-3.5" />}
          {live ? "Loading 3D…" : "Rotate in 3D"}
        </button>
      )}
      <figure className="pointer-events-none absolute bottom-3 left-3 w-[118px] overflow-hidden rounded-xl border border-white/20 bg-panel shadow-xl sm:w-[150px]">
        <Image src="/venues/village-hall/stage-end.jpg" alt="Photograph of the example hall stage" width={1024} height={442} className="aspect-[2/1] w-full object-cover" loading="eager" unoptimized />
        <figcaption className="flex items-center justify-between px-2 py-1.5 text-[10px] text-ink"><span>From this photo</span><ArrowDownRight className="h-3 w-3 text-forest" /></figcaption>
      </figure>
      <div className="pointer-events-none absolute bottom-3 right-3 hidden rounded-lg bg-canvas/80 px-2.5 py-1.5 text-[11px] text-muted backdrop-blur sm:block">
        Décor made from photos
      </div>
    </div>
  );
}
