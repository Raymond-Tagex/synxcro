import { COSTING_STATUS } from "@/lib/finance/costing-math";
import type { LoadedBomReport } from "@/lib/finance/bom-report";
import { rand } from "@/lib/warehouse/returns";

export const REPORT_KINDS = {
  ceo: "CEO summary",
  cash: "Cash flow by fortnight",
  suppliers: "Supplier commitments",
  categories: "Category cost breakdown",
  all: "All four reports",
} as const;
export type ReportKind = keyof typeof REPORT_KINDS;

const pct = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("en-ZA", { maximumFractionDigits: 1 })}%`);

/** The BOM finance reports, drawn the same on screen and on paper. Every figure comes from the loader; this only formats. */
export function BomReportView({ r, kind, scope }: { r: LoadedBomReport; kind: ReportKind; scope: string }) {
  const show = (k: ReportKind) => kind === "all" || kind === k;
  const s = r.summary;
  const issues = [
    s.noSupplier ? `${s.noSupplier} line${s.noSupplier === 1 ? "" : "s"} to buy with no chosen price (not in the totals)` : "",
    s.noCost ? `${s.noCost} line${s.noCost === 1 ? "" : "s"} from stock with no cost` : "",
    s.noDate ? `${s.noDate} line${s.noDate === 1 ? "" : "s"} with no needed-by date` : "",
    r.uncategorised ? `${r.uncategorised} line${r.uncategorised === 1 ? "" : "s"} uncategorised` : "",
  ].filter(Boolean);

  return (
    <div className="stack">
      {issues.length > 0 && <p className="notice small" style={{ margin: 0 }}><strong>Check:</strong> {issues.join(" · ")}.</p>}

      {show("ceo") && (
        <section className="stack" style={{ gap: 8 }}>
          <h2>CEO summary <span className="small muted">· {scope}</span></h2>
          <table className="list">
            <tbody>
              <tr><td>BOMs</td><td className="num">{s.boms} ({s.approved} approved)</td></tr>
              <tr><td>From the shelf (stock at its cost)</td><td className="num">{rand(s.stock)}</td></tr>
              <tr><td>To buy, ex VAT</td><td className="num">{rand(s.purchases)}</td></tr>
              <tr><td><strong>Total materials, ex VAT</strong></td><td className="num"><strong>{rand(s.total)}</strong></td></tr>
              <tr><td>Paid to suppliers, incl VAT</td><td className="num">{rand(s.purchasesIncl)}</td></tr>
              <tr><td>On approved BOMs / still open</td><td className="num">{rand(s.approvedTotal)} / {rand(s.openTotal)}</td></tr>
              <tr><td>Ordered (of what is bought)</td><td className="num">{rand(s.ordered)} · {pct(s.orderedPct)}</td></tr>
              <tr><td>Received</td><td className="num">{rand(s.received)} · {pct(s.receivedPct)}</td></tr>
              <tr><td>Ordered, not yet received</td><td className="num">{rand(s.outstanding)}</td></tr>
              <tr><td>Bought but not yet ordered</td><td className="num">{rand(s.notOrdered)}</td></tr>
            </tbody>
          </table>
          {r.jobs.length > 0 && (
            <div className="tablewrap">
              <table className="list">
                <thead><tr><th>Job card</th><th className="num">Quote</th><th className="num">Budget</th><th className="num">Actual</th><th className="num">Margin</th><th>Status</th></tr></thead>
                <tbody>
                  {r.jobs.map((j) => (
                    <tr key={j.id}>
                      <td><strong>{j.ref || "No JC number"}</strong><div className="small muted">{j.title}</div></td>
                      <td className="num">{j.quoted === null ? "—" : rand(j.quoted)}</td>
                      <td className="num">{j.budget === null ? "—" : rand(j.budget)}</td>
                      <td className="num">{rand(j.actual)}</td>
                      <td className="num">{j.margin === null ? "—" : `${rand(j.margin)} (${pct(j.marginPct)})`}</td>
                      <td>{COSTING_STATUS[j.status]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {r.perBom.length > 1 && (
            <div className="tablewrap">
              <table className="list">
                <thead><tr><th>BOM</th><th>Status</th><th className="num">Stock</th><th className="num">To buy ex VAT</th><th className="num">Total</th><th className="num">Ordered</th><th className="num">Received</th></tr></thead>
                <tbody>
                  {r.perBom.map((b) => (
                    <tr key={b.id}>
                      <td><strong>{b.number}</strong>{b.site ? <div className="small muted">{b.site}</div> : null}</td>
                      <td>{b.status}</td>
                      <td className="num">{rand(b.stock)}</td>
                      <td className="num">{rand(b.purchases)}</td>
                      <td className="num">{rand(b.total)}</td>
                      <td className="num">{rand(b.ordered)}</td>
                      <td className="num">{rand(b.received)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {show("cash") && (
        <section className="stack" style={{ gap: 8 }}>
          <h2>Cash flow by fortnight</h2>
          <p className="small muted" style={{ margin: 0 }}>Each line falls in the fortnight of its needed-by date: a purchase is paid for then. Stock from the shelf is not paid for again.</p>
          <div className="tablewrap">
            <table className="list">
              <thead><tr><th>Fortnight</th><th className="num">Lines</th><th className="num">Stock</th><th className="num">To buy ex VAT</th><th className="num">To pay incl VAT</th><th className="num">Ordered</th><th className="num">Received</th><th className="num">Not yet ordered</th></tr></thead>
              <tbody>
                {r.fortnights.length === 0 && <tr><td colSpan={8} className="muted">Nothing to show.</td></tr>}
                {r.fortnights.map((f) => (
                  <tr key={f.key}>
                    <td>{f.label}{f.past ? <span className="small muted"> · past</span> : null}</td>
                    <td className="num">{f.lines}</td>
                    <td className="num">{rand(f.stock)}</td>
                    <td className="num">{rand(f.purchases)}</td>
                    <td className="num"><strong>{rand(f.purchasesIncl)}</strong></td>
                    <td className="num">{rand(f.ordered)}</td>
                    <td className="num">{rand(f.received)}</td>
                    <td className="num">{rand(f.notOrdered)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {show("suppliers") && (
        <section className="stack" style={{ gap: 8 }}>
          <h2>Supplier commitments</h2>
          <div className="tablewrap">
            <table className="list">
              <thead><tr><th>Supplier</th><th>Purchase orders</th><th className="num">Lines</th><th className="num">Committed ex VAT</th><th className="num">incl VAT</th><th className="num">Ordered</th><th className="num">Received</th><th className="num">Outstanding</th><th className="num">Not yet ordered</th></tr></thead>
              <tbody>
                {r.suppliers.length === 0 && <tr><td colSpan={9} className="muted">Nothing is bought from a supplier yet.</td></tr>}
                {r.suppliers.map((x) => (
                  <tr key={x.supplier}>
                    <td><strong>{x.supplier}</strong></td>
                    <td className="small">{x.pos.join(", ") || x.boms.join(", ")}</td>
                    <td className="num">{x.lines}</td>
                    <td className="num">{rand(x.committed)}</td>
                    <td className="num">{rand(x.committedIncl)}</td>
                    <td className="num">{rand(x.ordered)}</td>
                    <td className="num">{rand(x.received)}</td>
                    <td className="num">{rand(x.outstanding)}</td>
                    <td className="num">{rand(x.notOrdered)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {show("categories") && (
        <section className="stack" style={{ gap: 8 }}>
          <h2>Category cost breakdown</h2>
          <div className="tablewrap">
            <table className="list">
              <thead><tr><th>Category</th><th className="num">Lines</th><th className="num">Stock</th><th className="num">To buy ex VAT</th><th className="num">Total</th><th className="num">Share</th></tr></thead>
              <tbody>
                {r.categories.map((c) => (
                  <tr key={c.category}>
                    <td>{c.category}</td>
                    <td className="num">{c.lines}</td>
                    <td className="num">{rand(c.stock)}</td>
                    <td className="num">{rand(c.purchases)}</td>
                    <td className="num"><strong>{rand(c.total)}</strong></td>
                    <td className="num">{pct(c.pct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
