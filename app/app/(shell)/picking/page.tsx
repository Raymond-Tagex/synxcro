import Link from "next/link";
import { notFound } from "next/navigation";
import { DocStatus } from "@/components/DocStatus";
import { getContext } from "@/lib/company";

export const metadata = { title: "Picking slips" };
const STATUSES = ["Draft", "Submitted", "Partially Picked", "Picked", "Short", "Converted To Delivery Note", "Cancelled"];

export default async function PickingPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const { q, status } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("slips", "view")) notFound();
  let query = ctx.supabase
    .from("picking_slips")
    .select("id, number, status, site_name, priority, required_by, created_at, stock_requests(number), picking_slip_lines(count)")
    .eq("company_id", ctx.companyId);
  if (status) query = query.eq("status", status);
  else query = query.not("status", "in", "(Cancelled,Converted To Delivery Note)");
  if (q) query = query.or(`number.ilike.%${q.replace(/[%_,()]/g, "")}%,site_name.ilike.%${q.replace(/[%_,()]/g, "")}%`);
  const { data } = await query.order("created_at", { ascending: false }).limit(200);
  return (
    <div className="stack">
      <div className="pagehead"><div><p className="label">Warehouse</p><h1>Picking slips</h1><p className="muted">Made from stock requests.</p></div></div>
      <form className="row" action="/app/picking">
        <input name="q" defaultValue={q ?? ""} placeholder="PS number or site" aria-label="Search picking slips" style={{ maxWidth: 320 }} />
        <select name="status" defaultValue={status ?? ""} aria-label="Status" style={{ maxWidth: 240 }}>
          <option value="">Open slips</option>
          {STATUSES.map((s) => <option key={s}>{s}</option>)}
        </select>
        <button className="btn ghost small" type="submit">Show</button>
      </form>
      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>Slip</th><th>Request</th><th>Site</th><th>Needed by</th><th className="num">Lines</th><th>Status</th></tr></thead>
          <tbody>
            {(data ?? []).length === 0 && <tr><td colSpan={6} className="muted">No picking slips.</td></tr>}
            {(data ?? []).map((s: any) => {
              const req = Array.isArray(s.stock_requests) ? s.stock_requests[0] : s.stock_requests;
              return (
                <tr key={s.id}>
                  <td><Link href={`/app/picking/${s.id}`}><strong>{s.number}</strong></Link>{s.priority === "Urgent" && <span className="pill failed" style={{ marginLeft: 6 }}>Urgent</span>}</td>
                  <td className="small">{req?.number ?? ""}</td>
                  <td>{s.site_name ?? "—"}</td>
                  <td className="small">{s.required_by ?? ""}</td>
                  <td className="num">{s.picking_slip_lines?.[0]?.count ?? 0}</td>
                  <td><DocStatus value={s.status} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
