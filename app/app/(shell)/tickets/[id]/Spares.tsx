import Link from "next/link";
import { LineEditor } from "@/components/LineEditor";
import { SubmitButton } from "@/components/SubmitButton";
import type { Context } from "@/lib/company";
import { loadSpares, spareState } from "@/lib/om/spares";
import { sastDate } from "@/lib/om/visits";
import { addSpares, recordSpareFitted, removeSpare, sendSparesToWarehouse } from "../spare-actions";

/**
 * Spares on a ticket: what was asked for, which trip takes it, where it is in the warehouse (read live from the SR
 * and picking slip), and what was fitted. Ask, send to the warehouse, record fitted, or take off with a reason.
 */
export async function Spares({ ctx, ticketId, live, visits }: { ctx: Context; ticketId: string; live: boolean; visits: { id: string; starts_at: string; status: string }[] }) {
  const spares = await loadSpares(ctx, ticketId);
  const canAdd = live && (ctx.can("tickets", "create") || ctx.can("tickets", "edit"));
  const canEdit = ctx.can("tickets", "edit");
  const canSend = live && ctx.can("requests", "create");
  const canOpenSr = ctx.can("requests", "view");
  const unsent = spares.filter((s) => !s.removed && !s.request_line_id && s.qty_fitted === null).length;
  const visitDate = new Map(visits.map((v) => [v.id, sastDate(v.starts_at)]));
  const openVisits = visits.filter((v) => !["Cancelled", "Rescheduled", "Completed"].includes(v.status));

  return (
    <section className="stack" id="spares">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2>Spares</h2>
        {canSend && unsent > 0 && (
          <form action={sendSparesToWarehouse}>
            <input type="hidden" name="ticket_id" value={ticketId} />
            <SubmitButton className="btn primary small" pendingText="Raising the request…">Send {unsent} to the warehouse</SubmitButton>
          </form>
        )}
      </div>
      {!canSend && live && unsent > 0 && <p className="small muted" style={{ margin: 0 }}>{unsent} spare{unsent === 1 ? " is" : "s are"} not sent to the warehouse yet. Someone who can raise stock requests sends them from here.</p>}
      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>Spare</th><th>Asked</th><th>Visit</th><th>Where it is</th><th>Fitted</th></tr></thead>
          <tbody>
            {spares.length === 0 && <tr><td colSpan={5} className="muted">No spares asked for.</td></tr>}
            {spares.map((s) => {
              const st = spareState(s);
              return (
                <tr key={s.id} style={s.removed ? { opacity: 0.6 } : undefined}>
                  <td>
                    {s.code && <strong>{s.code} </strong>}
                    <span className="small">{s.description}</span>
                    <div className="small muted">{s.created_by_name ?? ""}</div>
                  </td>
                  <td className="num">{s.qty_requested}{s.unit ? ` ${s.unit}` : ""}</td>
                  <td className="small">{s.visit_id ? <Link href={`/app/schedule/visit/${s.visit_id}`}>{visitDate.get(s.visit_id) ?? "Visit"}</Link> : <span className="muted">Not on a visit yet</span>}</td>
                  <td>
                    <span className={`pill ${st.tone}`}>{st.word}</span>
                    {st.detail && (
                      <div className="small muted">
                        {s.sr && canOpenSr && st.detail === s.sr.number ? <Link href={`/app/requests/${s.sr.id}`}>{st.detail}</Link> : st.detail}
                      </div>
                    )}
                  </td>
                  <td>
                    {s.qty_fitted !== null && <div className="num">{s.qty_fitted}</div>}
                    {canEdit && !s.removed && (
                      <details className="small">
                        <summary>{s.qty_fitted === null ? "Record fitted" : "Correct"} or take off</summary>
                        <form action={recordSpareFitted} className="row" style={{ marginTop: 6 }}>
                          <input type="hidden" name="ticket_id" value={ticketId} />
                          <input type="hidden" name="spare_id" value={s.id} />
                          <input name="qty_fitted" inputMode="decimal" defaultValue={s.qty_fitted ?? ""} placeholder="Qty (0 if none)" aria-label="Quantity fitted" style={{ maxWidth: 130 }} required />
                          <SubmitButton className="btn ghost small" pendingText="Saving…">Save fitted</SubmitButton>
                        </form>
                        <form action={removeSpare} className="row" style={{ marginTop: 6 }}>
                          <input type="hidden" name="ticket_id" value={ticketId} />
                          <input type="hidden" name="spare_id" value={s.id} />
                          <input name="reason" placeholder="Why it is taken off" aria-label="Reason" style={{ maxWidth: 220 }} required minLength={4} />
                          <SubmitButton className="btn ghost small" pendingText="Saving…">Take off</SubmitButton>
                        </form>
                      </details>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canAdd && (
        <details className="card">
          <summary><strong>Ask for spares</strong></summary>
          <form action={addSpares} className="form" style={{ marginTop: 12 }}>
            <input type="hidden" name="ticket_id" value={ticketId} />
            <LineEditor searchUrl="/api/stock/search?for=tickets" />
            <div className="grid cols-2">
              <label className="field">
                <span>For which visit</span>
                <select name="visit_id" defaultValue={openVisits.length === 1 ? openVisits[0].id : ""}>
                  <option value="">No visit yet (goes with the next one booked)</option>
                  {openVisits.map((v) => <option key={v.id} value={v.id}>{sastDate(v.starts_at)} · {v.status}</option>)}
                </select>
              </label>
              <label className="field"><span>Note (optional)</span><input name="note" placeholder="e.g. same model as the failed board" /></label>
            </div>
            <div className="row"><SubmitButton className="btn primary" pendingText="Saving…">Ask for these spares</SubmitButton></div>
          </form>
        </details>
      )}
    </section>
  );
}
