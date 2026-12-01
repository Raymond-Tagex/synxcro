import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { Wordmark } from "@/components/Wordmark";
import { getContext } from "@/lib/company";
import { loadBomView } from "@/lib/warehouse/bom-data";
import { rand } from "@/lib/warehouse/returns";

export const metadata = { title: "Purchase order" };

const qty = (n: number | string | null | undefined) => (n === null || n === undefined ? "" : Number(n).toLocaleString("en-ZA", { maximumFractionDigits: 3 }));

/** One supplier's purchase order on an approved BOM: its lines at the approved prices, ex VAT, then VAT and the total. */
export default async function PurchaseOrder({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ quote?: string }> }) {
  const { id } = await params;
  const { quote } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("boms", "view")) notFound();
  const view = await loadBomView(ctx, id);
  if (!view) notFound();
  const { bom, orders, vatRate } = view;
  const o = orders.find((x) => x.quote.id === quote);
  if (!o) notFound();
  const s = o.supplier ?? {};
  const issued = o.lines.map((l: any) => l.ordered_at).filter(Boolean).sort()[0] ?? null;
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Johannesburg" }) : "");
  const approved = bom.status === "Approved";

  return (
    <main className="on-light">
      <div className="noprint row" style={{ justifyContent: "center" }}>
        <Link className="btn ghost" href={`/app/bom/${bom.id}`}>← Back to BOM</Link>
        <a className="btn ghost" href={`/api/bom/po?bom=${bom.id}&quote=${o.quote.id}`}>Excel</a>
        <PrintButton />
      </div>
      <article className="doc">
        {!approved && <div className="copy-banner" style={{ background: "#fdeee2", color: "#e65100", borderColor: "#e65100" }}><strong>DRAFT: {bom.number} IS NOT APPROVED</strong></div>}
        <header>
          <div className="stack" style={{ gap: 6 }}>
            <p className="label">Purchase order</p>
            <h1 style={{ fontSize: 28 }}>{o.po}</h1>
            <p className="muted small">{issued ? `Ordered ${date(issued)}` : "Not yet marked ordered"} · {bom.number}{bom.site_name ? ` · ${bom.site_name}` : ""}</p>
          </div>
          <div style={{ textAlign: "right" }} className="stack">
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <img src="/mark.svg" alt="" width={28} height={28} />
              <Wordmark size={20} />
            </div>
            <strong>{ctx.companyName}</strong>
          </div>
        </header>

        <div className="meta small">
          <div>
            <span className="label">Supplier</span>
            <div><strong>{s.name ?? o.quote.supplier_name}</strong></div>
            {s.address && <div>{s.address}</div>}
            {s.vat_number && <div>VAT no. {s.vat_number}</div>}
          </div>
          <div>
            <span className="label">Contact</span>
            <div>{[s.contact_name, s.email, s.phone].filter(Boolean).join(" · ") || "—"}</div>
            <span className="label" style={{ marginTop: 8, display: "block" }}>Your quote</span>
            <div>{[o.quote.quote_ref, o.quote.quote_date].filter(Boolean).join(" · ") || "—"}</div>
          </div>
        </div>

        <table>
          <thead>
            <tr><th>#</th><th>Code</th><th>Description</th><th>Unit</th><th className="num">Qty</th><th className="num">Unit price</th><th className="num">Total ex VAT</th></tr>
          </thead>
          <tbody>
            {o.lines.map((l: any, i: number) => {
              const q = l.ordered_at ? Number(l.qty_ordered) : l.toOrder;
              const price = l.chosen?.ql.unit_price ?? 0;
              return (
                <tr key={l.id}>
                  <td className="num">{i + 1}</td>
                  <td>{l.code ?? ""}</td>
                  <td>{l.description}</td>
                  <td>{l.unit ?? ""}</td>
                  <td className="num">{qty(q)}</td>
                  <td className="num">{rand(price)}</td>
                  <td className="num">{rand(Math.round(q * price * 100) / 100)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <table style={{ maxWidth: 360, marginLeft: "auto" }}>
          <tbody>
            <tr><td>Total ex VAT</td><td className="num">{rand(o.exVat)}</td></tr>
            <tr><td>VAT ({Math.round(vatRate * 10000) / 100}%)</td><td className="num">{rand(o.vat)}</td></tr>
            <tr><td><strong>Total incl VAT</strong></td><td className="num"><strong>{rand(o.inclVat)}</strong></td></tr>
          </tbody>
        </table>

        <p className="small">Please quote <strong>{o.po}</strong> on your delivery note and invoice. Prices as quoted{o.quote.quote_ref ? ` (${o.quote.quote_ref})` : ""}, ex VAT.</p>

        <div className="grid cols-2" style={{ marginTop: 16 }}>
          <div className="sigbox stack" style={{ gap: 4, minHeight: 90 }}>
            <span className="label">Approved by</span>
            {bom.approved_at ? (
              <>
                <strong>{bom.approved_by_name ?? bom.approved_by_email}</strong>
                <span className="small muted">In SYNxCRO · {date(bom.approved_at)}</span>
              </>
            ) : (
              <span className="small muted">Not approved</span>
            )}
          </div>
          <div className="sigbox stack" style={{ gap: 4, minHeight: 90 }}>
            <span className="label">Ordered by</span>
            {o.lines.find((l: any) => l.ordered_at) ? (
              <strong>{(o.lines.find((l: any) => l.ordered_at) as any).ordered_by_name}</strong>
            ) : (
              <span className="small muted">Name, signature and date</span>
            )}
          </div>
        </div>
        <p className="small muted" style={{ marginTop: 12 }}>Generated by SYNxCRO · {bom.number} · prices per unit ex VAT</p>
      </article>
    </main>
  );
}
