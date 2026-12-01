import Link from "next/link";
import { notFound } from "next/navigation";
import { DocStatus } from "@/components/DocStatus";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext, todayISO } from "@/lib/company";
import { loadCosting } from "@/lib/finance/costing";
import { COSTING_STATUS, COST_CATEGORIES, STATUS_TONE } from "@/lib/finance/costing-math";
import { rand } from "@/lib/warehouse/returns";
import { addCostEntry, saveJobCosting, voidCostEntry } from "../actions";

export const metadata = { title: "Job costing" };

const pct = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("en-ZA", { maximumFractionDigits: 1 })}%`);

export default async function JobCostingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ message?: string }> }) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("costing", "view")) notFound();
  const [r] = await loadCosting(ctx, { jobIds: [id] });
  if (!r) notFound();
  const canEdit = ctx.can("costing", "edit");

  return (
    <div className="stack">
      <p className="small"><Link href="/app/costing">← Costing</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Job costing</p>
          <h1>{r.ref || "No JC number"} <span className={`pill ${STATUS_TONE[r.status]}`}>{COSTING_STATUS[r.status]}</span></h1>
          <p className="muted">{[r.title, r.site].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      {message && <p className="notice">{message}</p>}

      <section className="grid cols-3">
        <div className="card stack" style={{ gap: 4 }}>
          <span className="label">Client's quote</span>
          <span className="stat"><span className="value" style={{ fontSize: 28 }}>{r.quoted === null ? "—" : rand(r.quoted)}</span></span>
          <span className="small muted">Margin {r.margin === null ? "—" : rand(r.margin)} ({pct(r.marginPct)}){r.plannedMargin !== null ? ` · planned ${rand(r.plannedMargin)}` : ""}</span>
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="label">Budget</span>
          <span className="stat"><span className="value" style={{ fontSize: 28 }}>{r.budget === null ? "—" : rand(r.budget)}</span></span>
          <span className="small muted">{pct(r.budgetUsedPct)} used · {r.budgetVar === null ? "—" : rand(r.budgetVar)} left</span>
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="label">Actual cost</span>
          <span className="stat"><span className="value" style={{ fontSize: 28 }}>{rand(r.actual)}</span></span>
          <span className="small muted">All ex VAT</span>
        </div>
      </section>

      <section className="card stack" style={{ gap: 8 }}>
        <h2>How the cost is made up</h2>
        <table className="list">
          <tbody>
            <tr><td>Stock from the shelf (BOMs, at the stock list cost)</td><td className="num">{rand(r.stock)}</td></tr>
            <tr><td>Bought (BOMs, at the chosen supplier prices)</td><td className="num">{rand(r.purchases)}</td></tr>
            <tr><td>Less stock returned to the shelf</td><td className="num">−{rand(r.returnsCredit)}</td></tr>
            <tr><td><strong>Materials</strong></td><td className="num"><strong>{rand(r.materials)}</strong></td></tr>
            {COST_CATEGORIES.map((c) => <tr key={c}><td>{c}</td><td className="num">{rand(r.other[c])}</td></tr>)}
            <tr><td><strong>Actual cost</strong></td><td className="num"><strong>{rand(r.actual)}</strong></td></tr>
          </tbody>
        </table>
        {r.incomplete > 0 && <p className="small" style={{ margin: 0 }}><strong>The materials figure is low:</strong> {r.incomplete} BOM line{r.incomplete === 1 ? " has" : "s have"} no stock cost or no chosen price.</p>}
      </section>

      {canEdit ? (
        <form action={saveJobCosting} className="card form">
          <input type="hidden" name="job_id" value={r.id} />
          <h2>Budget and quote</h2>
          <div className="grid cols-3">
            <label className="field"><span>Budget (R, ex VAT)</span><input name="budget" inputMode="decimal" defaultValue={r.budget ?? ""} /></label>
            <label className="field"><span>Client's quote / project value (R, ex VAT)</span><input name="project_value" inputMode="decimal" defaultValue={r.quoted ?? ""} /></label>
          </div>
          <label className="field"><span>Notes</span><input name="notes" defaultValue={r.costing?.notes ?? ""} /></label>
          {r.costing?.updated_by && <p className="small muted" style={{ margin: 0 }}>Last set by {r.costing.updated_by} · {new Date(r.costing.updated_at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg" })}</p>}
          <div><SubmitButton pendingText="Saving…">Save budget and quote</SubmitButton></div>
        </form>
      ) : null}

      <section className="stack">
        <h2>BOMs on this job</h2>
        {r.boms.length === 0 ? (
          <p className="small muted">No BOM on this job card. A BOM belongs to a job when its stock request was raised for the job.</p>
        ) : (
          <div className="tablewrap">
            <table className="list">
              <thead><tr><th>BOM</th><th className="num">Lines</th><th className="num">From stock</th><th className="num">Bought</th><th>Missing</th><th>Status</th></tr></thead>
              <tbody>
                {r.boms.map((b) => (
                  <tr key={b.id}>
                    <td><Link href={`/app/bom/${b.id}`}><strong>{b.number}</strong></Link></td>
                    <td className="num">{b.lines}</td>
                    <td className="num">{rand(b.stock)}</td>
                    <td className="num">{rand(b.purchases)}</td>
                    <td className="small">{[b.noCost ? `${b.noCost} without a stock cost` : "", b.noPrice ? `${b.noPrice} without a chosen price` : ""].filter(Boolean).join(" · ") || "—"}</td>
                    <td><DocStatus value={b.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {r.returnRows.length > 0 && (
          <p className="small">
            <strong>Stock returns:</strong>{" "}
            {r.returnRows.map((x: any) => `${x.number} (${x.status}${["Received", "Closed"].includes(x.status) ? `, credit ${rand(Number(x.credit_value ?? 0))}` : ", not yet credited"})`).join(" · ")}
          </p>
        )}
      </section>

      <section className="stack">
        <h2>Other costs</h2>
        <div className="tablewrap">
          <table className="list">
            <thead><tr><th>Date</th><th>For</th><th>Description</th><th className="num">Amount ex VAT</th><th>Entered by</th>{canEdit && <th></th>}</tr></thead>
            <tbody>
              {r.entryRows.length === 0 && <tr><td colSpan={canEdit ? 6 : 5} className="muted">No other costs yet.</td></tr>}
              {r.entryRows.map((e: any) => (
                <tr key={e.id}>
                  <td>{e.cost_date}</td>
                  <td>{e.category}</td>
                  <td>{e.description}</td>
                  <td className="num">{rand(Number(e.amount))}</td>
                  <td className="small">{e.entered_by}</td>
                  {canEdit && (
                    <td>
                      <details>
                        <summary className="small">Void</summary>
                        <form action={voidCostEntry} className="row" style={{ marginTop: 6 }}>
                          <input type="hidden" name="job_id" value={r.id} />
                          <input type="hidden" name="entry_id" value={e.id} />
                          <input name="reason" required minLength={6} placeholder="Why" aria-label="Why the cost is voided" style={{ maxWidth: 200 }} />
                          <SubmitButton className="btn ghost small" pendingText="Voiding…">Void</SubmitButton>
                        </form>
                      </details>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canEdit && (
          <form action={addCostEntry} className="card form">
            <input type="hidden" name="job_id" value={r.id} />
            <div className="grid cols-3">
              <label className="field">
                <span>For</span>
                <select name="category" required defaultValue="">
                  <option value="" disabled>Choose</option>
                  {COST_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label className="field"><span>Date</span><input type="date" name="cost_date" defaultValue={todayISO()} /></label>
              <label className="field"><span>Amount (R, ex VAT)</span><input name="amount" inputMode="decimal" required /></label>
            </div>
            <label className="field"><span>Description</span><input name="description" required minLength={2} placeholder="e.g. 2 installers × 3 days, fuel to site" /></label>
            <div><SubmitButton pendingText="Adding…">Add cost</SubmitButton></div>
          </form>
        )}
      </section>
    </div>
  );
}
