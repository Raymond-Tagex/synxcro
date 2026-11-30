"use client";

import { useState } from "react";

/**
 * Opens the browser's print dialog. With `onPrint` (a server action), the print is recorded first,
 * so a document can count its reprints; a failure to record never stops the print.
 */
export function PrintButton({ label = "Print or save as PDF", onPrint }: { label?: string; onPrint?: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn primary"
      aria-busy={busy}
      disabled={busy}
      onClick={async () => {
        if (onPrint) {
          setBusy(true);
          try {
            await onPrint();
          } catch {
            /* printing matters more than the count */
          } finally {
            setBusy(false);
          }
        }
        window.print();
      }}
    >
      {busy ? "Preparing…" : label}
    </button>
  );
}
