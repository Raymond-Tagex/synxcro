import Link from "next/link";
import { notFound } from "next/navigation";
import { DocStatus } from "@/components/DocStatus";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { BOM_STATUSES, COUNTED_REQUEST } from "@/lib/warehouse/bom";
import { buildBom } from "./actions";

export const metadata = { title: "BOMs" };

export default async function BomsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; message?: string }> }) {
  const { q, status, message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("boms", "view")) notFound();

  let query = ctx.supabase
    .from("boms")
    .select("id, number, status, request_number, request_id, site_name, title, created_by_name, created_at, bom_lines(count)")
    .eq("company_id", ctx.companyId);
  if (status && (BOM_STATUSES as readonly string[]).includes(status)) query = query.eq("status", status);
  else if (status !== "all") query = query.neq("status", "Cancelled");
  const term = (q ?? "").replace(/[%_,()]/g, "").trim();
  if (term) query = query.or(`number.ilike.%${term}%,request_number.ilike.%${term}%,site_name.ilike.%${term}%,title.ilike.%${term}%`);
  const { data } = await query.order("created_at", { ascending: false }).limit(200);
  const rows = (data ?? []) as any[];

  // Counted requests with no BOM standing: what can be built next.
  const canBuild = ctx.can("boms", "create") && ctx.can("bom_lines", "create");
  let ready: any[] = [];
  if (canBuild) {
    const [{ data: reqs }, { data: standing }] = await Promise.all([
      ctx.supabase.from("stock_requests").select("id, number, request_site, status, checked_at").eq("company_id", ctx.companyId).in("status", COUNTED_REQUEST).order("checked_at", { ascending: false, nullsFirst: false }).limit(100),
      ctx.supabase.from("boms").select("request_id").eq("company_id", ctx.companyId).neq("status", "Cancelled"),
    ]);
    const taken = new Set(((standing ?? []) as any[]).map((b) => b.request_id));
    ready = ((reqs ?? []) as any[]).filter((r) => !taken.has(r.id));
  }

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">BOM</p>
          <h1>BOMs</h1>
          <p className="muted">What a counted stock request leaves to be bought, the quotes for it, and the price each line is bought at.</p>
        </div>
      </div>
      {message && <p className="notice">{message}</p>}

      <form className="row" action="/app/bom">
        <input name="q" defaultValue={q ?? ""} placeholder="BOM, request, site or title" aria-label="Search BOMs" style={{ maxWidth: 320 }} />
        <select name="status" defaultValue={status ?? ""} aria-label="Status" style={{ maxWidth: 220 }}>
          <option value="">All but cancelled</option>
          {BOM_STATUSES.map((s) => <option key={s}>{s}</option>)}
          <option value="all">All</option>
        </select>
        <button className="btn ghost small" type="submit">Show</button>
      </form>

      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>BOM</th><th>Stock request</th><th>Site / title</th><th className="num">Lines</th><th>Built</th><th>Status</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={6} className="muted">No BOMs yet.</td></tr>}
            {rows.map((b) => (
              <tr key={b.id}>
                <td><Link href={`/app/bom/${b.id}`}><strong>{b.number}</strong></Link></td>
                <td><Link href={`/app/requests/${b.request_id}`}>{b.request_number}</Link></td>
                <td>{[b.site_name, b.title].filter(Boolean).join(" · ") || "—"}</td>
                <td className="num">{b.bom_lines?.[0]?.count ?? 0}</td>
                <td className="small">{new Date(b.created_at).toLocaleDateString("en-ZA")}<div className="muted">{b.created_by_name}</div></td>
                <td><DocStatus value={b.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canBuild && (
        <section className="card stack" style={{ gap: 8 }}>
          <h2>Build a BOM</h2>
          <p className="small muted">From a stock request the warehouse has counted. Its lines and counts are copied; what the shelf doesn't cover is to be bought.</p>
          {ready.length === 0 ? (
            <p className="small muted">No counted stock request is waiting for a BOM.</p>
          ) : (
            ready.map((r) => (
              <form key={r.id} action={buildBom} className="row" style={{ justifyContent: "space-between" }}>
                <input type="hidden" name="request_id" value={r.id} />
                <span><Link href={`/app/requests/${r.id}`}><strong>{r.number}</strong></Link>{r.request_site ? ` · ${r.request_site}` : ""} · {r.status}</span>
                <SubmitButton className="btn ghost small" pendingText="Building…">Build BOM</SubmitButton>
              </form>
            ))
          )}
        </section>
      )}
    </div>
  );
}
