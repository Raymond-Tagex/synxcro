import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { Wordmark } from "@/components/Wordmark";
import { getContext } from "@/lib/company";
import { loadBomView } from "@/lib/warehouse/bom-data";
import { rand } from "@/lib/warehouse/returns";

export const metadata = { title: "BOM sheet" };

const qty = (n: number | null | undefined) => (n === null || n === undefined ? "" : Number(n).toLocaleString("en-ZA", { maximumFractionDigits: 3 }));

/**
 * The BOM sheet, A4 landscape: lines by category with counts, what is bought and from whom, and the totals.
 * ?qty=1 prints quantities only (no prices), for a quantity check before prices are in.
 */
export default async function BomSheet({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ qty?: string }> }) {
  const { id } = await params;
  const { qty: qtyOnly } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("boms", "view")) notFound();
  const view = await loadBomView(ctx, id);
  if (!view) notFound();
  const { bom, lines, totals, vatRate, bySupplier } = view;
  const prices = qtyOnly !== "1";

  const groups: { category: string; lines: typeof lines }[] = [];
  for (const l of lines) {
    const g = groups[groups.length - 1];
    if (g && g.category === l.category) g.lines.push(l);
    else groups.push({ category: l.category, lines: [l] });
  }
  const cols = prices ? 11 : 7;

  return (
    <main className="on-light">
      <style>{`@page { size: A4 landscape; margin: 12mm; } .doc.wide { max-width: 1100px; } .doc.wide td, .doc.wide th { padding: 5px 6px; font-size: 12px; }`}</style>
      <div className="noprint row" style={{ justifyContent: "center" }}>
        <Link className="btn ghost" href={`/app/bom/${bom.id}`}>← Back to BOM</Link>
        <PrintButton />
      </div>
      <article className="doc wide">
        <header>
          <div className="stack" style={{ gap: 6 }}>
            <p className="label">{prices ? "BOM sheet" : "BOM sheet · quantities only"}</p>
            <h1 style={{ fontSize: 26 }}>{bom.number}</h1>
            <p className="muted small">{bom.status} · from {bom.request_number}{bom.site_name ? ` · ${bom.site_name}` : ""}{bom.title ? ` · ${bom.title}` : ""}</p>
          </div>
          <div style={{ textAlign: "right" }} className="stack">
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <img src="/mark.svg" alt="" width={28} height={28} />
              <Wordmark size={20} />
            </div>
            <strong>{ctx.companyName}</strong>
            <span className="small muted">Printed {new Date().toLocaleDateString("en-ZA")}</span>
          </div>
        </header>

        <table>
          <thead>
            <tr>
              <th>#</th><th>Code</th><th>Description</th><th className="num">Required</th><th className="num">Warehouse</th><th className="num">From stock</th><th className="num">To buy</th>
              {prices && <><th className="num">Unit cost</th><th>Supplier</th><th className="num">Unit price</th><th className="num">Line total</th></>}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => [
              <tr key={`h-${g.category}`}><td colSpan={cols}><strong>{g.category}</strong></td></tr>,
              ...g.lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.line_no}</td>
                  <td>{l.code ?? ""}</td>
                  <td>{l.description}{l.unit ? ` · ${l.unit}` : ""}{l.note ? <div className="small muted">{l.note}</div> : null}</td>
                  <td className="num">{qty(l.qty_required)}</td>
                  <td className="num">{l.line_type === "Service" ? "—" : qty(l.qty_warehouse)}</td>
                  <td className="num">{qty(l.fromStock)}</td>
                  <td className="num"><strong>{qty(l.toOrder)}</strong></td>
                  {prices && (
                    <>
                      <td className="num">{l.warehouse_unit_cost === null ? "" : rand(Number(l.warehouse_unit_cost))}</td>
                      <td>{l.toOrder > 0 ? l.chosen?.quote.supplier_name ?? "Not chosen" : ""}</td>
                      <td className="num">{l.chosen && l.toOrder > 0 ? rand(l.chosen.ql.unit_price) : ""}</td>
                      <td className="num">{l.lineTotal === null ? "" : rand(l.lineTotal)}</td>
                    </>
                  )}
                </tr>
              )),
            ])}
          </tbody>
        </table>

        {prices && (
          <div className="grid cols-2" style={{ marginTop: 12 }}>
            <table>
              <tbody>
                <tr><td>From the shelf (warehouse value)</td><td className="num">{rand(totals.warehouseValue)}</td></tr>
                <tr><td>To buy, ex VAT</td><td className="num">{rand(totals.toBuyExVat)}</td></tr>
                <tr><td>VAT ({Math.round(vatRate * 10000) / 100}%)</td><td className="num">{rand(totals.vat)}</td></tr>
                <tr><td><strong>To buy, incl VAT</strong></td><td className="num"><strong>{rand(totals.toBuyInclVat)}</strong></td></tr>
              </tbody>
            </table>
            <table>
              <thead><tr><th>Supplier</th><th className="num">Lines</th><th className="num">Ex VAT</th></tr></thead>
              <tbody>
                {bySupplier.length === 0 && <tr><td colSpan={3} className="muted">No prices chosen yet.</td></tr>}
                {bySupplier.map((s) => <tr key={s.name}><td>{s.name}</td><td className="num">{s.lines}</td><td className="num">{rand(s.exVat)}</td></tr>)}
              </tbody>
            </table>
          </div>
        )}
        {prices && totals.linesUnpriced > 0 && <p className="small"><strong>{totals.linesUnpriced} line{totals.linesUnpriced === 1 ? "" : "s"} to buy without a chosen price</strong> are not in the totals.</p>}

        <div className="sig3">
          {[
            { r: "Prepared by", who: bom.created_by_name ?? bom.created_by_email, at: bom.created_at },
            { r: "Quantities signed off by", who: bom.qty_signed_off_by_name ?? bom.qty_signed_off_by_email, at: bom.qty_signed_off_at },
            { r: "Approved by", who: bom.approved_by_name ?? bom.approved_by_email, at: bom.approved_at },
          ].map(({ r, who, at }) => (
            <div key={r} className="sigbox stack" style={{ gap: 4, minHeight: 90 }}>
              <span className="label">{r}</span>
              {who && at ? (
                <>
                  <strong>{who}</strong>
                  <span className="small muted">In SYNxCRO · {new Date(at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" })}</span>
                </>
              ) : (
                <span className="small muted">Name, signature and date</span>
              )}
            </div>
          ))}
        </div>
        <p className="small muted" style={{ marginTop: 12 }}>Generated by SYNxCRO{prices ? " · prices per unit ex VAT" : ""} · BOM built by {bom.created_by_name ?? bom.created_by_email}</p>
      </article>
    </main>
  );
}
