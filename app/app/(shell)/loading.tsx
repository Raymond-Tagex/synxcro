/** Shown at once while the next page is fetched, so a click or a new category never looks like nothing happened. */
export default function Loading() {
  return (
    <div className="stack" role="status" aria-live="polite" aria-label="Loading">
      <p className="label row" style={{ gap: 8 }}><span className="spinner" aria-hidden="true" /> Loading…</p>
      <div className="skeleton" style={{ height: 34, width: "45%" }} />
      <div className="skeleton" style={{ height: 120 }} />
      <div className="skeleton" style={{ height: 220 }} />
    </div>
  );
}
