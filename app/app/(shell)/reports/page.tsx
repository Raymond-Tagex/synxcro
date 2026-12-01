import Link from "next/link";
import { notFound } from "next/navigation";
import { getContext, todayISO } from "@/lib/company";
import { ROLES } from "@/lib/warehouse/delivery";
import { GROUPS, REPORTS, SORTS, filterLines, groupLines, readLines, readParams, toQuery, type Line } from "@/lib/warehouse/reports";

export const metadata = { title: "Reports" };

const qtyFmt = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-ZA", { maximumFractionDigits: 3 }));
const dateFmt = (d: string) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" }) : "—");
const SHOWN = 500;

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  const seesSlips = ctx.can("slips", "view");
  const seesNotes = ctx.can("deliveries", "view");
  if (!seesSlips && !seesNotes) notFound();
  const p = readParams(sp);
  const ran = sp.report !== undefined;

  // ── At a glance: the Tagex dashboard cards, each defined once here ─────
  const count = async (table: string, f: (q: any) => any) => {
    const { count: n } = await f(ctx.supabase.from(table).select("id", { count: "exact", head: true }).eq("company_id", ctx.companyId));
    return n ?? 0;
  };
  const today = todayISO();
  const [psOut, psReady, psShort, dnToday, dnOut, awaiting, returnsOpen] = await Promise.all([
    seesSlips ? count("picking_slips", (q) => q.in("status", ["Submitted", "Partially Picked"])) : null,
    seesSlips ? count("picking_slips", (q) => q.eq("status", "Picked")) : null,
    seesSlips ? count("picking_slips", (q) => q.eq("status", "Short")) : null,
    seesNotes ? count("deliveries", (q) => q.eq("planned_date", today).neq("status", "Cancelled")) : null,
    seesNotes ? count("deliveries", (q) => q.in("status", ["Ready for Delivery", "Out for Delivery"])) : null,
    seesNotes
      ? ctx.supabase
          .from("deliveries")
          .select("id, signoffs(role, replaced_at)")
          .eq("company_id", ctx.companyId)
          .in("status", ["Out for Delivery", "Delivered", "Partially Delivered"])
          .then(({ data }) => (data ?? []).filter((d: any) => ROLES.some((r) => !(d.signoffs ?? []).some((s: any) => s.role === r && !s.replaced_at))).length)
      : null,
    ctx.can("returns", "view") ? count("stock_returns", (q) => q.in("status", ["Submitted", "Received"])) : null,
  ]);
  const cards = [
    { group: "Picking slips", label: "Outstanding", n: psOut, hint: "With the warehouse: submitted or partly picked", href: "/app/picking" },
    { group: "Picking slips", label: "Ready", n: psReady, hint: "Picked and signed, not yet a delivery note", href: "/app/picking?status=Picked" },
    { group: "Picking slips", label: "Short", n: psShort, hint: "Signed with items short, not yet a delivery note", href: "/app/picking?status=Short" },
    { group: "Deliveries", label: "Today", n: dnToday, hint: "Delivery date is today", href: "/app/deliver?show=open" },
    { group: "Deliveries", label: "Outstanding", n: dnOut, hint: "Ready for delivery or out for delivery", href: "/app/deliver?show=pod" },
    { group: "Deliveries", label: "Awaiting signature", n: awaiting, hint: "Out or delivered, still open, not all three signatures in", href: "/app/deliver?show=open" },
    { group: "Returns", label: "Open", n: returnsOpen, hint: "Submitted or received, not yet closed", href: "/app/returns" },
  ].filter((c) => c.n !== null);

  // ── The report, only once asked for (it reads every line) ─────────────
  let lines: Line[] = [];
  let error = "";
  if (ran) {
    try {
      lines = filterLines(await readLines(ctx, p.kind), p);
    } catch (e: any) {
      error = e?.message ?? "The report could not be read.";
    }
  }
  const groups = ran && p.report === "allocation" ? groupLines(lines, p.group, p.sort) : [];
  const total = Math.round(lines.reduce((t, r) => t + r.qty, 0) * 1000) / 1000;
  const docCount = new Set(lines.map((r) => r.doc)).size;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Warehouse</p>
          <h1>Reports</h1>
          <p className="muted">The warehouse at a glance, and what has gone to sites.</p>
        </div>
      </div>

      <section className="grid cols-3">
        {cards.map((c) => (
          <Link key={c.group + c.label} href={c.href} className="card stack" style={{ gap: 4, color: "inherit", textDecoration: "none" }}>
            <span className="label">{c.group}</span>
            <span className="stat"><span className="value">{c.n}</span></span>
            <strong>{c.label}</strong>
            <span className="small muted">{c.hint}</span>
          </Link>
        ))}
      </section>

      <form className="card form" action="/app/reports">
        <div className="grid cols-3">
          <label className="field">
            <span>Report</span>
            <select name="report" defaultValue={p.report}>
              {Object.entries(REPORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="field"><span>From</span><input type="date" name="from" defaultValue={p.from} /></label>
          <label className="field"><span>To</span><input type="date" name="to" defaultValue={p.to} /></label>
          <label className="field">
            <span>Documents</span>
            <select name="kind" defaultValue={p.kind}>
              <option value="both">Picking slips and delivery notes</option>
              <option value="ps">Picking slips</option>
              <option value="dn">Delivery notes</option>
            </select>
          </label>
          <label className="field">
            <span>Group by (stock sent to sites)</span>
            <select name="group" defaultValue={p.group}>
              {Object.entries(GROUPS).map(([k, v]) => <option key={k} value={k}>By {v.label.toLowerCase()}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Sort</span>
            <select name="sort" defaultValue={p.sort}>
              {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>
        <label className="field"><span>Search</span><input type="search" name="q" defaultValue={p.q} placeholder="Site, job card, stock code, item, document, serial…" /></label>
        <p className="small muted" style={{ margin: 0 }}>
          A picking slip counts what was picked (or what was required, if nothing was picked yet); a delivery note counts what was sent.
          With both selected, a slip that became a delivery note is counted once, as the note. Cancelled documents are left out.
        </p>
        <div className="row">
          <button className="btn primary" type="submit">Run report</button>
          {ran && !error && lines.length > 0 && <a className="btn ghost" href={`/api/reports/xlsx?${toQuery(p)}`}>Export to Excel</a>}
        </div>
      </form>

      {error && <p className="notice">{error}</p>}

      {ran && !error && (
        <section className="stack">
          <h2>{REPORTS[p.report]}</h2>
          <p className="small muted">
            {lines.length.toLocaleString("en-ZA")} line{lines.length === 1 ? "" : "s"} from {docCount.toLocaleString("en-ZA")} document{docCount === 1 ? "" : "s"}
            {p.report === "allocation" ? ` · ${qtyFmt(total)} in total` : ""}
            {p.from || p.to ? ` · ${p.from ? dateFmt(p.from) : "the beginning"} to ${p.to ? dateFmt(p.to) : "today"}` : ""}
            {p.q ? ` · matching “${p.q}”` : ""}
          </p>

          {lines.length === 0 ? (
            <p className="card empty">Nothing matches.</p>
          ) : p.report === "allocation" ? (
            <div className="tablewrap">
              <table className="list">
                <thead>
                  <tr><th>{GROUPS[p.group].label}</th><th className="num">Quantity</th><th className="num">Lines</th><th className="num">Documents</th><th className="num">Sites</th><th>Latest</th></tr>
                </thead>
                <tbody>
                  {groups.map((g) => (
                    <tr key={g.key}>
                      <td>{g.key}</td>
                      <td className="num">{qtyFmt(g.qty)}{g.unit ? <span className="muted small"> {g.unit}</span> : null}</td>
                      <td className="num">{g.lines}</td>
                      <td className="num">{g.docs}</td>
                      <td className="num">{g.sites}</td>
                      <td>{dateFmt(g.last)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              <div className="tablewrap">
                <table className="list">
                  <thead>
                    {p.report === "variances" ? (
                      <tr><th>Delivery note</th><th>Date</th><th>Site</th><th>Item</th><th className="num">Sent</th><th className="num">Received</th><th className="num">Difference</th><th>Reason</th></tr>
                    ) : (
                      <tr><th>Serial number</th><th>Item</th><th>Document</th><th>Date</th><th>Site</th><th>Job card</th><th>Status</th></tr>
                    )}
                  </thead>
                  <tbody>
                    {lines.slice(0, SHOWN).map((r, i) => {
                      const href = r.kind === "Delivery note" ? `/app/deliver/${r.docId}` : `/app/picking/${r.docId}`;
                      const item = <>{r.code ? <strong>{r.code} </strong> : null}{r.desc}</>;
                      return p.report === "variances" ? (
                        <tr key={i}>
                          <td><Link href={href}>{r.doc}</Link></td>
                          <td>{dateFmt(r.date)}</td>
                          <td>{r.site}</td>
                          <td>{item}</td>
                          <td className="num">{qtyFmt(r.qty)}</td>
                          <td className="num">{qtyFmt(r.received)}</td>
                          <td className="num"><strong>{qtyFmt((r.received ?? 0) - r.qty)}</strong></td>
                          <td>{r.varianceReason || "—"}{r.varianceNote ? <div className="small muted">{r.varianceNote}</div> : null}</td>
                        </tr>
                      ) : (
                        <tr key={i}>
                          <td><strong>{r.serial}</strong></td>
                          <td>{item}</td>
                          <td><Link href={href}>{r.doc}</Link></td>
                          <td>{dateFmt(r.date)}</td>
                          <td>{r.site}</td>
                          <td>{r.jc}</td>
                          <td>{r.status}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {lines.length > SHOWN && <p className="small muted">Showing the first {SHOWN} of {lines.length.toLocaleString("en-ZA")}. Export to Excel for all of them.</p>}
            </>
          )}
        </section>
      )}
    </div>
  );
}
