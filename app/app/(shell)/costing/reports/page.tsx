import Link from "next/link";
import { notFound } from "next/navigation";
import { BomReportView, REPORT_KINDS, type ReportKind } from "@/components/BomReportView";
import { getContext } from "@/lib/company";
import { loadBomReport } from "@/lib/finance/bom-report";

export const metadata = { title: "BOM finance reports" };

/** The BOM finance reports (Tagex bomreport.js): one BOM or every BOM standing; on screen, printed or as Excel. */
export default async function BomReportsPage({ searchParams }: { searchParams: Promise<{ bom?: string; kind?: string }> }) {
  const { bom, kind: rawKind } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("costing", "view") || !ctx.can("boms", "view")) notFound();
  const kind: ReportKind = rawKind && rawKind in REPORT_KINDS ? (rawKind as ReportKind) : "ceo";
  const { data: bomRows } = await ctx.supabase.from("boms").select("id, number, status, site_name").eq("company_id", ctx.companyId).neq("status", "Cancelled").order("number", { ascending: false }).limit(300);
  const boms = (bomRows ?? []) as any[];
  const chosen = bom ? boms.find((b) => b.id === bom) : null;
  const report = await loadBomReport(ctx, chosen?.id);
  const scope = chosen ? `${chosen.number}${chosen.site_name ? ` · ${chosen.site_name}` : ""} (${chosen.status})` : `every BOM not cancelled (${report.boms.length})`;
  const qs = new URLSearchParams({ ...(chosen ? { bom: chosen.id } : {}), kind }).toString();

  return (
    <div className="stack">
      <p className="small"><Link href="/app/costing">← Costing</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Finance</p>
          <h1>BOM finance reports</h1>
          <p className="muted">For finance and the CEO: what the BOMs commit, when it is paid, to whom, and on what. Ex VAT unless it says otherwise.</p>
        </div>
        <div className="row">
          <a className="btn ghost small" href={`/print/bom-report?${qs}`}>Print</a>
          <a className="btn ghost small" href={`/api/bom-report/xlsx?${qs}`}>Excel</a>
        </div>
      </div>
      <form className="row" action="/app/costing/reports">
        <select name="bom" defaultValue={chosen?.id ?? ""} aria-label="Which BOM" style={{ maxWidth: 320 }}>
          <option value="">Every BOM not cancelled</option>
          {boms.map((b) => <option key={b.id} value={b.id}>{b.number}{b.site_name ? ` · ${b.site_name}` : ""} · {b.status}</option>)}
        </select>
        <select name="kind" defaultValue={kind} aria-label="Which report" style={{ maxWidth: 260 }}>
          {Object.entries(REPORT_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="btn ghost small" type="submit">Show</button>
      </form>
      <BomReportView r={report} kind={kind} scope={scope} />
    </div>
  );
}
