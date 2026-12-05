import { CheckCircle2, TriangleAlert } from "lucide-react";
import { fitLabel, type FitResult } from "@/lib/fit";

export function FitBadge({ result, className = "" }: { result: FitResult; className?: string }) {
  const ok = result.fits;
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold ${
        ok ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300" : "border-red-400/40 bg-red-400/10 text-red-300"
      } ${className}`}
    >
      {ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <TriangleAlert className="h-3.5 w-3.5" />}
      {fitLabel(result)}
    </span>
  );
}
