import { notFound } from "next/navigation";
import { MODULES } from "@/lib/company";

export default async function ModulePage({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params;
  const m = MODULES.find((x) => x.key === module && !x.ready);
  if (!m) notFound();
  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Coming soon</p>
          <h1>{m.label}</h1>
        </div>
      </div>
      <div className="card stack" style={{ maxWidth: 640 }}>
        <p>{m.blurb}</p>
        <p className="muted">
          This module is on the SYNxCRO roadmap after Schedule and Deliver. It will use the same clients, sites and jobs you
          set up now, so nothing needs to be entered twice.
        </p>
      </div>
    </div>
  );
}
