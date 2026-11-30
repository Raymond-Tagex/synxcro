import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { Wordmark } from "@/components/Wordmark";
import { getContext } from "@/lib/company";

export const metadata = { title: "Stock-check sheet" };

/** The sheet the warehouse counts from: every line, where it lives, and a box for the count. */
export default async function StockCheckSheet({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getContext();
  if (!ctx.can("requests", "view")) notFound();
  const { data: r } = await ctx.supabase.from("stock_requests").select("*, jobs(jc_number, title)").eq("id", id).maybeSingle();
  if (!r) notFound();
  const { data: lines } = await ctx.supabase
    .from("stock_request_lines")
    .select("*, stock_items(current_stock, storage_location, bin_number)")
    .eq("request_id", id).eq("removed", false).order("line_no");
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const job = one(r.jobs);
  return (
    <main className="on-light">
      <div className="noprint row" style={{ justifyContent: "center" }}>
        <Link className="btn ghost" href={`/app/requests/${r.id}`}>← Back to request</Link>
        <PrintButton />
      </div>
      <article className="doc">
        <header>
          <div className="stack" style={{ gap: 6 }}>
            <p className="label">Stock-check sheet</p>
            <h1 style={{ fontSize: 28 }}>{r.number}</h1>
            <p className="muted small">{r.status}{r.priority === "Urgent" ? " · URGENT" : ""}</p>
          </div>
          <div style={{ textAlign: "right" }} className="stack">
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}><img src="/mark.svg" alt="" width={28} height={28} /><Wordmark size={20} /></div>
            <strong>{ctx.companyName}</strong>
          </div>
        </header>
        <div className="meta small">
          <div><span className="label">Site</span><div>{r.request_site ?? "—"}</div></div>
          <div><span className="label">Job card</span><div>{job ? `${job.jc_number ?? ""} ${job.title}` : "—"}</div></div>
          <div><span className="label">Requested by</span><div>{r.requested_by ?? "—"}</div></div>
          <div><span className="label">Needed by</span><div>{r.required_by ?? "—"}</div></div>
        </div>
        <table>
          <thead><tr><th>#</th><th>Code</th><th>Description</th><th>Unit</th><th>Location</th><th className="num">Asked</th><th className="num">On hand</th><th className="num">Found</th></tr></thead>
          <tbody>
            {(lines ?? []).map((l: any) => {
              const s = one(l.stock_items);
              return (
                <tr key={l.id}>
                  <td>{l.line_no}</td><td>{l.code ?? ""}</td><td>{l.description}</td><td>{l.unit ?? ""}</td>
                  <td>{s ? [s.storage_location, s.bin_number].filter(Boolean).join(" · ") : ""}</td>
                  <td className="num">{Number(l.qty_required)}</td>
                  <td className="num">{s?.current_stock ?? ""}</td>
                  <td className="num" style={{ minWidth: 70, borderBottom: "1px solid #000" }}>{l.qty_found ?? ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="meta small" style={{ marginTop: 24 }}>
          <div className="sigbox"><span className="label">Counted by</span></div>
          <div className="sigbox"><span className="label">Date and signature</span></div>
        </div>
        <p className="small muted">Write 0 when none is found. Leave nothing blank.</p>
      </article>
    </main>
  );
}
