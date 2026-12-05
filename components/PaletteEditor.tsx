"use client";

import { STYLES } from "@/lib/styles";

export type Palette = [string, string, string, string];

export const PALETTE_LABELS = ["Base", "Linen", "Florals", "Accent"] as const;

/** Extra quick palettes on top of the five style presets. */
const EXTRA: { label: string; palette: Palette }[] = [
  { label: "Dusty blue", palette: ["#2f4458", "#f2efe9", "#9fb4c7", "#c7a96b"] },
  { label: "Lilac", palette: ["#4a3b5c", "#f5f0f2", "#c7a8d6", "#b9a27a"] },
  { label: "Champagne", palette: ["#3b342c", "#f7f1e6", "#e9d6b8", "#c6a15b"] },
];

export const QUICK_PALETTES = [...STYLES.map((s) => ({ label: s.label, palette: s.palette })), ...EXTRA];

/**
 * Four colour slots + one-click palettes. onChange fires on every picker move,
 * so a VenueScene using the same palette recolours live.
 */
export function PaletteEditor({
  value,
  onChange,
  compact = false,
}: {
  value: Palette;
  onChange: (p: Palette) => void;
  compact?: boolean;
}) {
  const set = (i: number, c: string) => {
    const next = [...value] as Palette;
    next[i] = c;
    onChange(next);
  };
  const same = (p: readonly string[]) => p.every((c, i) => c.toLowerCase() === value[i].toLowerCase());

  return (
    <div>
      <div className="grid grid-cols-4 gap-2">
        {value.map((c, i) => (
          <label key={i} className="group cursor-pointer text-center" title={`Change ${PALETTE_LABELS[i].toLowerCase()} colour`}>
            <span
              className={`block rounded-xl border border-line transition group-hover:scale-[1.04] group-hover:border-sage/60 ${compact ? "h-9" : "h-12"}`}
              style={{ background: c }}
            />
            <input type="color" value={c} className="sr-only" onChange={(e) => set(i, e.target.value)} />
            <span className="mt-1 block text-[11px] text-muted">{PALETTE_LABELS[i]}</span>
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {QUICK_PALETTES.map((q) => (
          <button
            key={q.label}
            type="button"
            title={q.label}
            aria-label={`Use ${q.label} palette`}
            onClick={() => onChange([...q.palette] as Palette)}
            className={`flex overflow-hidden rounded-full border-2 transition hover:scale-110 ${same(q.palette) ? "border-sage" : "border-line"}`}
          >
            {q.palette.map((c, i) => (
              <span key={i} className="h-5 w-2.5" style={{ background: c }} />
            ))}
          </button>
        ))}
      </div>
    </div>
  );
}
