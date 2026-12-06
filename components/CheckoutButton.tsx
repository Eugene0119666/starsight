"use client";

import { useEffect, useState } from "react";
import { CreditCard, X } from "lucide-react";

type Row = { label: string; value: string };

/**
 * Upgrade or Buy on Plans & credits: opens an order summary. Card payment is not connected yet, so the pay button
 * stays off and says nothing is charged, rather than a checkout that takes no money and grants no credits.
 */
export function CheckoutButton({ label, title, rows, total, primary = false }: { label: string; title: string; rows: Row[]; total: string; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`${primary ? "btn-primary" : "btn-ghost"} w-full justify-center px-4 py-2.5 text-sm`}>
        {label}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-6" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label={title} className="card w-full max-w-md overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
              <h2 className="font-semibold">{title}</h2>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-muted hover:bg-sage-soft hover:text-ink" aria-label="Close" autoFocus>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 p-5">
              <dl className="space-y-2 text-sm">
                {rows.map((r) => (
                  <div key={r.label} className="flex justify-between gap-4">
                    <dt className="text-muted">{r.label}</dt>
                    <dd className="text-right font-medium">{r.value}</dd>
                  </div>
                ))}
                <div className="flex justify-between gap-4 border-t border-line pt-2 text-base">
                  <dt className="font-semibold">Total</dt>
                  <dd className="font-semibold">{total}</dd>
                </div>
              </dl>
              <p className="flex items-center gap-2 text-sm text-muted">
                <CreditCard className="h-4 w-4 shrink-0 text-sage" /> Card or FPX online banking
              </p>
              <button type="button" disabled className="btn-primary w-full justify-center px-4 py-3 opacity-60">
                Pay {total}
              </button>
              <p className="text-center text-xs text-muted">Online payment opens soon. Nothing is charged today.</p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
