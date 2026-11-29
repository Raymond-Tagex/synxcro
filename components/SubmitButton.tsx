"use client";

import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

/**
 * A submit button that shows progress while its form's action runs:
 * a spinner, a running timer, and a reassurance line on slow actions.
 */
export function SubmitButton({
  children,
  className = "btn primary",
  pendingText = "Working…",
  slowAfter = 8,
  slowText = "Still working, please don't close this page.",
  style,
}: {
  children: React.ReactNode;
  className?: string;
  pendingText?: string;
  slowAfter?: number;
  slowText?: string;
  style?: any;
}) {
  const { pending } = useFormStatus();
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (!pending) {
      setSeconds(0);
      return;
    }
    const started = Date.now();
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250);
    return () => clearInterval(t);
  }, [pending]);

  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <span className="submitwrap">
      <button type="submit" className={className} disabled={pending} aria-busy={pending} style={style}>
        {pending ? (
          <>
            <span className="spinner" aria-hidden="true" />
            {pendingText} <span className="timer">{clock}</span>
          </>
        ) : (
          children
        )}
      </button>
      {pending && seconds >= slowAfter && (
        <span className="small muted slowhint" role="status">{slowText}</span>
      )}
    </span>
  );
}
