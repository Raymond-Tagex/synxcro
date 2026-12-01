import Link from "next/link";
import { notFound } from "next/navigation";
import { getContext } from "@/lib/company";
import { loadCosting } from "@/lib/finance/costing";
import { COSTING_STATUS, STATUS_TONE, costTotals } from "@/lib/finance/costing-math";
import { rand } from "@/lib/warehouse/returns";

export const metadata = { title: "Costing" };

const pct = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("en-ZA", { maximumFractionDigits: 1 })}%`);

export default async function CostingPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; all?: string; message?: string }> }) {
  const { q, status, all, message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("costing", "view")) notFound();
  let rows = await loadCosting(ctx, { allJobs: all === "1" });
  const term = (q ?? "").trim().toLowerCase();
  if (term) rows = rows.filter((r) => `${r.ref} ${r.title} ${r.site}`.toLowerCase().includes(term));
  if (status && COSTING_STATUS[status]) rows = rows.filter((r) => r.status === status);
  const t = costTotals(rows);
  const query = (extra: Record<string, string>) => new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), ...(all ? { all } : {}), ...extra }).toString();

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Finance</p>
          <h1>Costing</h1>
          <p className="muted">Budget, the client's quote and what each job card has cost, ex VAT. Materials come from the job's BOMs, less stock returned to the shelf.</p>
        </div>
        <div className="row">
          {ctx.can("boms", "view") && <a className="btn ghost small" href="/app/costing/reports">BOM finance reports</a>}
          <a className="btn ghost small" href={`/api/costing/xlsx?${query({})}`}>Export to Excel</a>
        </div>
      </div>
      {message && <p className="notice">{message}</p>}

      <section className="grid cols-3">
        <div className="card stack" style={{ gap: 4 }}>
          <span className="label">Quoted to clients</span>
          <span className="stat"><span className="value" style={{ fontSize: 28 }}>{rand(t.quoted)}</span></span>
          <span className="small muted">Margin {rand(t.margin)} ({pct(t.marginPct)}) on the jobs with a quote</span>
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="label">Budget</span>
          <span className="stat"><span className="value" style={{ fontSize: 28 }}>{rand(t.budget)}</span></span>
          <span className="small muted">{pct(t.budgetUsedPct)} used · {rand(t.budgetVar)} left on the budgeted jobs</span>
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="label">Actual cost</span>
          <span className="stat"><span className="value" style={{ fontSize: 28 }}>{rand(t.actual)}</span></span>
          <span className="small muted">Materials {rand(t.materials)} · other {rand(t.other)} · {t.jobs} job{t.jobs === 1 ? "" : "s"}</span>
        </div>
      </section>
      <p className="small">
        <strong>{t.loss}</strong> at a loss · <strong>{t.over}</strong> over budget · <strong>{t.watch}</strong> above 90% of budget · <strong>{t.unset}</strong> with no budget or quote
      </p>

      <form className="row" action="/app/costing">
        <input name="q" defaultValue={q ?? ""} placeholder="Job card, title or site" aria-label="Search job cards" style={{ maxWidth: 300 }} />
        <select name="status" defaultValue={status ?? ""} aria-label="Status" style={{ maxWidth: 240 }}>
          <option value="">Every status</option>
          {Object.entries(COSTING_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" name="all" value="1" defaultChecked={all === "1"} style={{ width: 20, height: 20 }} /> Every job card</label>
        <button className="btn ghost small" type="submit">Show</button>
      </form>

      <div className="tablewrap">
        <table className="list">
          <thead>
            <tr>
              <th>Job card</th><th className="num">Budget</th><th className="num">Quote</th><th className="num">Materials</th><th className="num">Other</th>
              <th className="num">Actual</th><th className="num">Budget left</th><th className="num">Margin</th><th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={9} className="muted">No job cards with a budget, a quote, a cost, a BOM or a return yet. Tick "Every job card" to set one up.</td></tr>
            )}
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link href={`/app/costing/${r.id}`}><strong>{r.ref || "No JC number"}</strong></Link>
                  <div className="small muted">{[r.title, r.site].filter(Boolean).join(" · ")}</div>
                  {(r.incomplete > 0 || r.unapproved > 0) && (
                    <div className="small">{[r.incomplete ? `${r.incomplete} BOM line${r.incomplete === 1 ? "" : "s"} without a cost or price` : "", r.unapproved ? `${r.unapproved} BOM${r.unapproved === 1 ? "" : "s"} not approved` : ""].filter(Boolean).join(" · ")}</div>
                  )}
                </td>
                <td className="num">{r.budget === null ? "—" : rand(r.budget)}</td>
                <td className="num">{r.quoted === null ? "—" : rand(r.quoted)}</td>
                <td className="num">{rand(r.materials)}</td>
                <td className="num">{rand(r.otherTotal)}</td>
                <td className="num"><strong>{rand(r.actual)}</strong></td>
                <td className="num">{r.budgetVar === null ? "—" : rand(r.budgetVar)}<div className="small muted">{pct(r.budgetUsedPct)} used</div></td>
                <td className="num">{r.margin === null ? "—" : rand(r.margin)}<div className="small muted">{pct(r.marginPct)}</div></td>
                <td><span className={`pill ${STATUS_TONE[r.status]}`}>{COSTING_STATUS[r.status]}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
