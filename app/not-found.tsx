import Link from "next/link";

export default function NotFound() {
  return (
    <main className="main on-light" style={{ margin: "80px auto" }}>
      <div className="card stack" style={{ maxWidth: 480, margin: "0 auto" }}>
        <h1>Page not found</h1>
        <p className="muted">That page doesn&apos;t exist in SYNxCRO.</p>
        <Link className="btn primary" href="/app">Back to Today</Link>
      </div>
    </main>
  );
}
