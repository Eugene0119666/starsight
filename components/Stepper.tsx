import { Check, type LucideIcon } from "lucide-react";

export interface StepDef {
  title: string;
  icon: LucideIcon;
}

export function Stepper<S extends number>({
  steps,
  current,
  reached,
  onSelect,
}: {
  steps: StepDef[];
  current: S;
  reached: S;
  onSelect: (s: S) => void;
}) {
  return (
    <div className="card grid grid-cols-3 overflow-hidden">
      {steps.map(({ title, icon: Icon }, i) => {
        const n = (i + 1) as S;
        const active = n === current;
        const done = n < reached && !active;
        const locked = n > reached;
        return (
          <button
            key={title}
            disabled={locked}
            aria-current={active ? "step" : undefined}
            onClick={() => onSelect(n)}
            className={`flex items-center gap-2 border-b-2 px-2 py-3 sm:gap-3 sm:px-4 text-left transition ${
              active ? "border-sage bg-sage-tint" : "border-transparent hover:bg-sage-tint/60"
            } disabled:cursor-not-allowed disabled:opacity-50`}
          >
            <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${active ? "bg-canvas" : "bg-sage-tint"} text-forest`}>
              {done ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" strokeWidth={1.8} />}
            </span>
            <span className="leading-tight">
              <span className="block text-[10px] font-semibold tracking-[0.14em] text-muted">STEP {n}</span>
              <span className="block text-sm font-semibold">{title}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
