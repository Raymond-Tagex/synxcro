import Link from "next/link";
import { notFound } from "next/navigation";
import { DocStatus } from "@/components/DocStatus";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { CONDITIONS, DISPOSITIONS, rand } from "@/lib/warehouse/returns";
import { cancelReturn, closeReturn, receiveReturn } from "../actions";

export const metadata = { title: "Stock return" };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" }) : "—");

export default async function ReturnPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ message?: string }> }) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("returns", "view")) notFound();
  const { data: r } = await ctx.supabase.from("stock_returns").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!r) notFound();
  const ret = r as any;
  const { data: lineRows } = await ctx.supabase.from("stock_return_lines").select("*").eq("return_id", id).order("line_no");
  const lines = (lineRows ?? []) as any[];

  const mine = (ret.raised_by_email ?? "").toLowerCase() === ctx.email.toLowerCase();
  const canReceive = ret.status === "Submitted" && ctx.can("returns", "edit") && ctx.can("return_lines", "edit");
  const canClose = ret.status === "Received" && ctx.can("returns", "edit");
  const canCancel = ret.status === "Submitted" && (mine || ctx.canManageUsers);
  const counted = ret.status === "Received" || ret.status === "Closed";

  return (
    <div className="stack">
      <p className="small"><Link href="/app/returns">← Stock returns</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Stock return</p>
          <h1>{ret.number} <DocStatus value={ret.status} /></h1>
          <p className="muted">Against <Link href={`/app/deliver/${ret.delivery_id}`}>{ret.dn_number}</Link>{ret.site_name ? ` · ${ret.site_name}` : ""}</p>
        </div>
      </div>
      {message && <p className="notice">{message}</p>}

      <section className="card">
        <div className="grid cols-3 small">
          <div><span className="label">Reason</span><div>{ret.reason}</div></div>
          <div><span className="label">Brought back by</span><div>{ret.returned_by}</div></div>
          <div><span className="label">Raised by</span><div>{ret.raised_by_name ?? ret.raised_by_email} · {when(ret.submitted_at)}</div></div>
          <div><span className="label">Received by</span><div>{ret.received_by_name ? `${ret.received_by_name} · ${when(ret.received_at)}` : "Not yet"}</div></div>
          <div><span className="label">Credit (back on the shelf)</span><div>{counted ? rand(ret.credit_value) : "Worked out when received"}</div></div>
          <div><span className="label">Stock system reference</span><div>{ret.stock_ref ?? "—"}</div></div>
        </div>
        {ret.notes && <p className="small" style={{ marginTop: 12 }}>{ret.notes}</p>}
      </section>

      {canReceive && !mine ? (
        <form action={receiveReturn} className="stack">
          <input type="hidden" name="id" value={ret.id} />
          <h2>Receive</h2>
          <p className="small muted">Count every line (0 if nothing came, never more than was returned). Only Good stock goes Back to Stock; damaged or faulty stock goes to Quarantine, Supplier / RMA or Scrap.</p>
          <div className="tablewrap">
            <table className="list">
              <thead><tr><th>#</th><th>Item</th><th className="num">Returned</th><th>Counted</th><th>Condition</th><th>Goes to</th></tr></thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={l.id}>
                    <td>{i + 1}</td>
                    <td>{l.code ? <strong>{l.code} </strong> : null}{l.description}{l.serial_number ? <div className="small muted">S/N {l.serial_number}</div> : null}{l.line_note ? <div className="small muted">{l.line_note}</div> : null}</td>
                    <td className="num">{l.qty_returned}</td>
                    <td><input name={`got_${l.id}`} inputMode="decimal" defaultValue={l.qty_returned} style={{ width: 90 }} aria-label={`Counted, line ${i + 1}`} /></td>
                    <td>
                      <select name={`condition_${l.id}`} defaultValue="Good" aria-label={`Condition, line ${i + 1}`}>
                        {CONDITIONS.map((c) => <option key={c}>{c}</option>)}
                      </select>
                    </td>
                    <td>
                      <select name={`disposition_${l.id}`} defaultValue="Back to Stock" aria-label={`Goes to, line ${i + 1}`}>
                        {DISPOSITIONS.map((d) => <option key={d}>{d}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div><SubmitButton pendingText="Receiving…">Receive return</SubmitButton></div>
        </form>
      ) : (
        <div className="tablewrap">
          <table className="list">
            <thead><tr><th>#</th><th>Item</th><th className="num">Delivered</th><th className="num">Returned</th><th className="num">Counted</th><th>Condition</th><th>Goes to</th><th className="num">Credit</th></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.id}>
                  <td>{i + 1}</td>
                  <td>{l.code ? <strong>{l.code} </strong> : null}{l.description}{l.serial_number ? <div className="small muted">S/N {l.serial_number}</div> : null}{l.line_note ? <div className="small muted">{l.line_note}</div> : null}</td>
                  <td className="num">{l.qty_delivered}</td>
                  <td className="num">{l.qty_returned}</td>
                  <td className="num">{l.qty_received ?? "—"}</td>
                  <td>{l.condition ?? "—"}</td>
                  <td>{l.disposition ?? "—"}</td>
                  <td className="num">{counted ? rand(l.credit_value) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canReceive && mine && <p className="notice">You raised {ret.number}, so someone else in the warehouse must receive it.</p>}

      {canClose && (
        <form action={closeReturn} className="card form">
          <input type="hidden" name="id" value={ret.id} />
          <h2>Close</h2>
          <p className="small muted">Close the return once it is booked into the stock system. SYNxCRO records the return; it does not move stock in that system.</p>
          <label className="field"><span>Stock system reference</span><input name="stock_ref" required minLength={2} maxLength={60} /></label>
          <div><SubmitButton className="btn dark" pendingText="Closing…">Close return</SubmitButton></div>
        </form>
      )}
      {ret.status === "Cancelled" && <p className="notice">Cancelled: {ret.cancel_reason}</p>}

      {ret.log && (
        <section className="card stack" style={{ gap: 6 }}>
          <h2>Return log</h2>
          <p className="small" style={{ whiteSpace: "pre-line", margin: 0 }}>{ret.log}</p>
        </section>
      )}

      {canCancel && (
        <details className="card">
          <summary>Cancel this return</summary>
          <form action={cancelReturn} className="stack" style={{ marginTop: 12, gap: 8 }}>
            <input type="hidden" name="id" value={ret.id} />
            <label className="field"><span>Reason</span><input name="reason" required minLength={3} /></label>
            <div><SubmitButton className="btn ghost" pendingText="Cancelling…">Cancel return</SubmitButton></div>
          </form>
        </details>
      )}
    </div>
  );
}
