import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { Wordmark } from "@/components/Wordmark";
import { getContext } from "@/lib/company";

export const metadata = { title: "Picking slip" };

export default async function PickingSlipPrint({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getContext();
  if (!ctx.can("slips", "view")) notFound();
  const { data: s } = await ctx.supabase.from("picking_slips").select("*, stock_requests(number), jobs(jc_number, title)").eq("id", id).maybeSingle();
  if (!s) notFound();
  const { data: lines } = await ctx.supabase.from("picking_slip_lines").select("*").eq("slip_id", id).order("line_no");
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const req = one(s.stock_requests), job = one(s.jobs);
  return (
    <main className="on-light">
      <div className="noprint row" style={{ justifyContent: "center" }}>
        <Link className="btn ghost" href={`/app/picking/${s.id}`}>← Back to slip</Link>
        <PrintButton />
      </div>
      <article className="doc">
        <header>
          <div className="stack" style={{ gap: 6 }}>
            <p className="label">Picking slip</p>
            <h1 style={{ fontSize: 28 }}>{s.number}</h1>
            <p className="muted small">{s.status}{s.priority === "Urgent" ? " · URGENT" : ""}</p>
          </div>
          <div style={{ textAlign: "right" }} className="stack">
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}><img src="/mark.svg" alt="" width={28} height={28} /><Wordmark size={20} /></div>
            <strong>{ctx.companyName}</strong>
          </div>
        </header>
        <div className="meta small">
          <div><span className="label">Stock request</span><div>{req?.number ?? "—"}</div></div>
          <div><span className="label">Job card</span><div>{job ? `${job.jc_number ?? ""} ${job.title}` : "—"}</div></div>
          <div><span className="label">Site</span><div>{s.site_name ?? "—"}</div></div>
          <div><span className="label">Needed by</span><div>{s.required_by ?? "—"}</div></div>
        </div>
        {s.special_instructions && <p className="small"><strong>Instructions:</strong> {s.special_instructions}</p>}
        <table>
          <thead><tr><th>#</th><th>Code</th><th>Description</th><th>Unit</th><th>Location</th><th className="num">Required</th><th className="num">Picked</th><th>Serial</th></tr></thead>
          <tbody>
            {(lines ?? []).map((l: any) => (
              <tr key={l.id}>
                <td>{l.line_no}</td><td>{l.code ?? ""}</td><td>{l.description}</td><td>{l.unit ?? ""}</td><td>{l.warehouse_location ?? ""}</td>
                <td className="num">{Number(l.qty_required)}</td>
                <td className="num" style={{ minWidth: 70, borderBottom: "1px solid #000" }}>{l.qty_picked ?? ""}</td>
                <td>{l.serial_number ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="meta small" style={{ marginTop: 24 }}>
          <div className="sigbox">
            <span className="label">Picked by</span>
            <div>{s.picked_by ?? ""}</div>
            {s.signature && <img src={s.signature} alt={`Signature of ${s.picked_by ?? "picker"}`} style={{ maxHeight: 80 }} />}
          </div>
          <div className="sigbox"><span className="label">Date</span><div>{s.picked_at ? new Date(s.picked_at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg" }) : ""}</div></div>
        </div>
      </article>
    </main>
  );
}
