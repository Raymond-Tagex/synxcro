import Link from "next/link";
import { notFound } from "next/navigation";
import { DocStatus } from "@/components/DocStatus";
import { getContext } from "@/lib/company";
import { RETURN_STATUSES, rand } from "@/lib/warehouse/returns";

export const metadata = { title: "Stock returns" };

export default async function ReturnsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; message?: string }> }) {
  const { q, status, message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("returns", "view")) notFound();
  let query = ctx.supabase
    .from("stock_returns")
    .select("id, number, status, dn_number, delivery_id, site_name, reason, returned_by, submitted_at, credit_value, stock_return_lines(count)")
    .eq("company_id", ctx.companyId);
  if (status && (RETURN_STATUSES as readonly string[]).includes(status)) query = query.eq("status", status);
  else if (status !== "all") query = query.in("status", ["Submitted", "Received"]);
  const term = (q ?? "").replace(/[%_,()]/g, "").trim();
  if (term) query = query.or(`number.ilike.%${term}%,dn_number.ilike.%${term}%,site_name.ilike.%${term}%,returned_by.ilike.%${term}%`);
  const { data } = await query.order("submitted_at", { ascending: false }).limit(200);
  const rows = (data ?? []) as any[];

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Warehouse</p>
          <h1>Stock returns</h1>
          <p className="muted">Stock back from site against a delivery note. Raised by one person, received by another.</p>
        </div>
        {ctx.can("returns", "create") && <Link className="btn primary" href="/app/returns/new">Raise a return</Link>}
      </div>
      {message && <p className="notice">{message}</p>}
      <form className="row" action="/app/returns">
        <input name="q" defaultValue={q ?? ""} placeholder="SRN, DN number, site or who returned it" aria-label="Search stock returns" style={{ maxWidth: 320 }} />
        <select name="status" defaultValue={status ?? ""} aria-label="Status" style={{ maxWidth: 240 }}>
          <option value="">Open (submitted or received)</option>
          {RETURN_STATUSES.map((s) => <option key={s}>{s}</option>)}
          <option value="all">All</option>
        </select>
        <button className="btn ghost small" type="submit">Show</button>
      </form>
      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>Return</th><th>Delivery note</th><th>Site</th><th>Reason</th><th className="num">Lines</th><th className="num">Credit</th><th>Status</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="muted">No stock returns.</td></tr>}
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/app/returns/${r.id}`}><strong>{r.number}</strong></Link><div className="small muted">{new Date(r.submitted_at).toLocaleDateString("en-ZA")} · {r.returned_by}</div></td>
                <td><Link href={`/app/deliver/${r.delivery_id}`}>{r.dn_number}</Link></td>
                <td>{r.site_name ?? "—"}</td>
                <td>{r.reason}</td>
                <td className="num">{r.stock_return_lines?.[0]?.count ?? 0}</td>
                <td className="num">{r.status === "Received" || r.status === "Closed" ? rand(r.credit_value) : "—"}</td>
                <td><DocStatus value={r.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
