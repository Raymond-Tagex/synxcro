import Link from "next/link";
import { notFound } from "next/navigation";
import { DocStatus } from "@/components/DocStatus";
import { getContext } from "@/lib/company";

export const metadata = { title: "Stock requests" };
const STATUSES = ["Requested", "Part Picked", "Checked", "Stock Check Only", "Converted To Picking Slip", "Cancelled"];

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; message?: string }> }) {
  const { q, status, message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("requests", "view")) notFound();
  let query = ctx.supabase
    .from("stock_requests")
    .select("id, number, status, request_site, requested_by, required_by, priority, requested_at, jobs(jc_number), stock_request_lines(count)")
    .eq("company_id", ctx.companyId)
    .eq("stock_request_lines.removed", false);
  if (status) query = query.eq("status", status);
  else query = query.not("status", "in", "(Cancelled,Stock Check Only,Converted To Picking Slip)");
  if (q) query = query.or(`number.ilike.%${q.replace(/[%_,()]/g, "")}%,request_site.ilike.%${q.replace(/[%_,()]/g, "")}%,requested_by.ilike.%${q.replace(/[%_,()]/g, "")}%`);
  const { data } = await query.order("requested_at", { ascending: false }).limit(200);

  return (
    <div className="stack">
      <div className="pagehead">
        <div><p className="label">Warehouse</p><h1>Stock requests</h1></div>
        {ctx.can("requests", "create") && <Link className="btn primary" href="/app/requests/new">New stock request</Link>}
      </div>
      {message && <p className="notice">{message}</p>}
      <form className="row" action="/app/requests">
        <input name="q" defaultValue={q ?? ""} placeholder="SR number, site or person" aria-label="Search requests" style={{ maxWidth: 320 }} />
        <select name="status" defaultValue={status ?? ""} aria-label="Status" style={{ maxWidth: 240 }}>
          <option value="">Open requests</option>
          {STATUSES.map((s) => <option key={s}>{s}</option>)}
        </select>
        <button className="btn ghost small" type="submit">Show</button>
      </form>
      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>Request</th><th>Site</th><th>Job card</th><th>Requested by</th><th>Needed by</th><th className="num">Lines</th><th>Status</th></tr></thead>
          <tbody>
            {(data ?? []).length === 0 && <tr><td colSpan={7} className="muted">No requests.</td></tr>}
            {(data ?? []).map((r: any) => {
              const job = Array.isArray(r.jobs) ? r.jobs[0] : r.jobs;
              return (
                <tr key={r.id}>
                  <td><Link href={`/app/requests/${r.id}`}><strong>{r.number}</strong></Link>{r.priority === "Urgent" && <span className="pill failed" style={{ marginLeft: 6 }}>Urgent</span>}</td>
                  <td>{r.request_site ?? "—"}</td>
                  <td className="small">{job?.jc_number ?? ""}</td>
                  <td className="small">{r.requested_by}</td>
                  <td className="small">{r.required_by ?? ""}</td>
                  <td className="num">{r.stock_request_lines?.[0]?.count ?? 0}</td>
                  <td><DocStatus value={r.status} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
