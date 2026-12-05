"use client";

import { useRef } from "react";
import { checkFit, clampToSpace, footprint } from "@/lib/fit";
import type { Item, Placement, Space } from "@/lib/types";

/**
 * Top-down plan of the space, to scale. Drag an item to move it; positions snap to 5 cm.
 * The back of the space is at the top. Fit is re-checked after every move.
 */
export function SpacePlan({
  space,
  placements,
  items,
  selectedId,
  onSelect,
  onMove,
  className = "h-[340px]",
}: {
  space: Space;
  placements: Placement[];
  items: Item[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onMove?: (id: string, xCm: number, zCm: number) => void;
  className?: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; dx: number; dz: number } | null>(null);
  const byId = new Map(items.map((i) => [i.id, i]));
  const W = space.widthCm;
  const D = space.kind === "table" ? space.widthCm : space.depthCm;
  const pad = Math.max(W, D) * 0.06;
  const font = Math.max(W, D) / 34;

  const toCm = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return null;
    const pt = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: pt.x - W / 2, z: D / 2 - pt.y };
  };
  const snap = (n: number) => Math.round(n / 5) * 5;

  return (
    <svg
      ref={svgRef}
      viewBox={`${-pad} ${-pad} ${W + pad * 2} ${D + pad * 2}`}
      className={`w-full touch-none select-none rounded-2xl border border-line bg-canvas ${className}`}
      role="img"
      aria-label={`Plan of the space, ${W} by ${D} cm`}
      onPointerMove={(e) => {
        const d = drag.current;
        const it = d && byId.get(placements.find((p) => p.id === d.id)?.itemId ?? "");
        const p = d && placements.find((x) => x.id === d.id);
        if (!d || !it || !p || !onMove) return;
        const c = toCm(e.clientX, e.clientY);
        if (!c) return;
        const next = clampToSpace(it, space, { xCm: snap(c.x - d.dx), zCm: snap(c.z - d.dz), rotationDeg: p.rotationDeg });
        if (next.xCm !== p.xCm || next.zCm !== p.zCm) onMove(d.id, snap(next.xCm), snap(next.zCm));
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerLeave={() => (drag.current = null)}
    >
      {space.kind === "table" ? (
        <circle cx={W / 2} cy={D / 2} r={W / 2} fill="#1e1d1a" stroke="#948e82" strokeWidth={font / 6} />
      ) : (
        <>
          <rect x={0} y={0} width={W} height={D} fill="#1e1d1a" stroke="#2e2c28" strokeWidth={font / 6} />
          <line x1={0} y1={0} x2={W} y2={0} stroke="#c27650" strokeWidth={font / 2.5} />
          <text x={W / 2} y={-pad / 3} textAnchor="middle" fontSize={font * 0.8} fill="#948e82">
            {space.kind === "stage" ? "Stage wall" : "Back wall"} · {W} cm
          </text>
          <text x={W / 2} y={D + pad * 0.7} textAnchor="middle" fontSize={font * 0.8} fill="#948e82">
            Front · {D} cm deep
          </text>
        </>
      )}

      {placements.map((p) => {
        const it = byId.get(p.itemId);
        if (!it) return null;
        const { w, d } = footprint(it, p.rotationDeg);
        const fit = checkFit(it, space, p);
        const cx = p.xCm + W / 2;
        const cy = D / 2 - p.zCm;
        const sel = p.id === selectedId;
        const fill = p.tint ?? it.colours[0] ?? "#948e82";
        return (
          <g
            key={p.id}
            className={onMove ? "cursor-grab active:cursor-grabbing" : undefined}
            onPointerDown={(e) => {
              onSelect?.(p.id);
              if (!onMove) return;
              const c = toCm(e.clientX, e.clientY);
              if (!c) return;
              (e.currentTarget.ownerSVGElement ?? e.currentTarget).setPointerCapture?.(e.pointerId);
              drag.current = { id: p.id, dx: c.x - p.xCm, dz: c.z - p.zCm };
            }}
          >
            <rect
              x={cx - w / 2}
              y={cy - d / 2}
              width={w}
              height={d}
              rx={Math.min(w, d) * 0.08}
              fill={fill}
              fillOpacity={0.55}
              stroke={fit.fits ? (sel ? "#ece6da" : "#c27650") : "#f87171"}
              strokeWidth={(sel ? font / 3 : font / 5)}
              strokeDasharray={fit.fits ? undefined : `${font / 2} ${font / 3}`}
            />
            {w > font * 3 && (
              <text x={cx} y={cy + font * 0.35} textAnchor="middle" fontSize={font} fill="#ece6da" pointerEvents="none">
                {it.name.length > 18 ? `${it.name.slice(0, 17)}…` : it.name}
                {p.qty > 1 ? ` ×${p.qty}` : ""}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
