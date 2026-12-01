"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/**
 * One progress indicator for the whole app: a bar across the top and a "Loading…" label.
 * It starts when someone follows a link, submits a form, refreshes or leaves the page, and stops when the
 * new page has arrived or the form's action has finished (its SubmitButton is no longer busy).
 */
export function ProgressBar() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [active, setActive] = useState(false);
  const [width, setWidth] = useState(0);
  const formRef = useRef(false);
  const startedAt = useRef(0);

  const start = (fromForm = false) => {
    formRef.current = fromForm;
    startedAt.current = Date.now();
    setWidth(8);
    setActive(true);
  };

  // A new page (or new search) has arrived: finish.
  useEffect(() => {
    setActive(false);
  }, [pathname, search]);

  // While active: creep towards 90%; for a form, stop once nothing on the page is busy any more; give up after 60s.
  useEffect(() => {
    if (!active) {
      setWidth((w) => (w ? 100 : 0));
      const t = setTimeout(() => setWidth(0), 300);
      return () => clearTimeout(t);
    }
    const t = setInterval(() => {
      setWidth((w) => Math.min(90, w + (90 - w) * 0.08));
      const elapsed = Date.now() - startedAt.current;
      if (formRef.current && elapsed > 600 && !document.querySelector('[aria-busy="true"]')) setActive(false);
      if (elapsed > 60000) setActive(false);
    }, 200);
    return () => clearInterval(t);
  }, [active]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !a.href || a.target === "_blank" || a.hasAttribute("download")) return;
      const to = new URL(a.href, location.href);
      if (to.origin !== location.origin) return;
      if (to.pathname === location.pathname && to.search === location.search) return; // same page or a #section
      start();
    };
    const onSubmit = (e: SubmitEvent) => {
      if (e.defaultPrevented) return;
      const form = e.target as HTMLFormElement;
      // A search form (method GET) loads a new page; anything else runs an action.
      start(form.method?.toLowerCase() !== "get");
    };
    const onLeave = () => start();
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, []);

  return (
    <>
      <div className="progressbar" aria-hidden="true" style={{ width: `${width}%`, opacity: width ? 1 : 0 }} />
      {active && (
        <div className="progresslabel noprint" role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" /> Loading…
        </div>
      )}
    </>
  );
}
