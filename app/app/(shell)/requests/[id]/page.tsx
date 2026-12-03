import Link from "next/link";
import { notFound } from "next/navigation";
import { DocStatus } from "@/components/DocStatus";
import { LineEditor } from "@/components/LineEditor";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { createAdminClient } from "@/lib/supabase/admin";
import { COUNTED_REQUEST } from "@/lib/warehouse/bom";
import { buildBom } from "../../bom/actions";
import {
  addLines, cancelRequest, createPartSlip, createSlip, markChecked, removeLine, resetRequest, saveCounts, stockCheckOnly,
} from "../actions";

export const metadata = { title: "Stock request" };
const has = (v: unknown) => v !== null && v !== undefined;

export default async function RequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ message?: string }> }) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("requests", "view")) notFound();
  const { data: r } = await ctx.supabase
    .from("stock_requests")
    .select("*, jobs(jc_number, title), sites(name), clients(name)")
    .eq("id", id)
    .eq("company_id", ctx.companyId)
    .maybeSingle();
  if (!r) notFound();
  const [{ data: lines }, { data: slips }] = await Promise.all([
    ctx.supabase.from("stock_request_lines").select("*, stock_items(current_stock, storage_location, bin_number)").eq("request_id", id).eq("removed", false).order("line_no"),
    ctx.supabase.from("picking_slips").select("id, number, status").eq("request_id", id).order("created_at"),
  ]);
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const job = one(r.jobs), client = one(r.clients);
  const L = (lines ?? []) as any[];
  const slipNo = new Map<string, any>(((slips ?? []) as any[]).map((s: any) => [s.id, s]));
  const counting = ["Requested", "Part Picked"].includes(r.status);
  const canCount = counting && ctx.can("request_lines", "edit");
  const counted = L.filter((l) => has(l.qty_found)).length;
  const partReady = L.filter((l) => !l.picking_slip_id && has(l.qty_found) && Number(l.qty_found) > 0).length;
  const open = r.status === "Requested" && L.every((l) => !has(l.qty_found) && !l.picking_slip_id);
  const admin = ctx.canManageUsers;
  // Raised from a service ticket's spares (0022): name the ticket. Read with the service client, filtered by company.
  const { data: fromTicket } = r.ticket_id
    ? await createAdminClient().from("tickets").select("id, ticket_ref").eq("id", r.ticket_id).eq("company_id", ctx.companyId).maybeSingle()
    : { data: null };
  const fact = (k: string, v: any) => (v ? <div><span className="label">{k}</span><div>{v}</div></div> : null);
  // Its BOM, or the button to build one once the warehouse has counted it.
  const { data: bomRow } = ctx.can("boms", "view")
    ? await ctx.supabase.from("boms").select("id, number, status").eq("request_id", id).neq("status", "Cancelled").maybeSingle()
    : { data: null };
  const mayBuild = !bomRow && COUNTED_REQUEST.includes(r.status) && ctx.can("boms", "create") && ctx.can("bom_lines", "create");

  return (
    <div className="stack">
      <p className="small"><Link href="/app/requests">← Stock requests</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Stock request</p>
          <h1>{r.number} <DocStatus value={r.status} /></h1>
          <p className="muted">{counted} of {L.length} lines counted</p>
        </div>
        <div className="row">
          <Link className="btn ghost small" href={`/print/stock-check/${r.id}`} target="_blank">Stock-check sheet</Link>
          {bomRow && <Link className="btn ghost small" href={`/app/bom/${(bomRow as any).id}`}>{(bomRow as any).number} ({(bomRow as any).status})</Link>}
          {mayBuild && (
            <form action={buildBom}>
              <input type="hidden" name="request_id" value={r.id} />
              <input type="hidden" name="from" value="request" />
              <SubmitButton className="btn ghost small" pendingText="Building…">Build BOM</SubmitButton>
            </form>
          )}
        </div>
      </div>
      {message && <p className="notice">{message}</p>}

      <section className="card grid cols-2 small">
        {fact("Site", r.request_site ?? one(r.sites)?.name)}
        {fact("Client", client?.name)}
        {fact("Job card", job ? `${job.jc_number ?? ""} ${job.title}`.trim() : null)}
        {fact("Service ticket", fromTicket ? (ctx.can("tickets", "view") ? <Link href={`/app/tickets/${fromTicket.id}#spares`}>{fromTicket.ticket_ref}</Link> : fromTicket.ticket_ref) : null)}
        {fact("Requested by", r.requested_by)}
        {fact("Requested", new Date(r.requested_at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg" }))}
        {fact("Needed by", r.required_by)}
        {fact("Priority", r.priority)}
        {fact("Checked", r.checked_at ? `${r.checked_by ?? ""}, ${new Date(r.checked_at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg" })}` : null)}
        {(slips ?? []).length > 0 && (
          <div><span className="label">Picking slips</span><div>{(slips ?? []).map((s: any) => <Link key={s.id} href={`/app/picking/${s.id}`} style={{ marginRight: 8 }}>{s.number} ({s.status})</Link>)}</div></div>
        )}
        {r.notes && <div style={{ gridColumn: "1 / -1" }}><span className="label">Notes</span><div style={{ whiteSpace: "pre-wrap" }}>{r.notes}</div></div>}
      </section>

      <form className="stack" action={saveCounts}>
        <input type="hidden" name="id" value={r.id} />
        <div className="tablewrap">
          <table className="list">
            <thead><tr><th>#</th><th>Code</th><th>Description</th><th>Unit</th><th className="num">Asked</th><th className="num">On hand</th><th>Where</th><th className="num">Found</th><th>Slip</th>{open && admin && <th></th>}</tr></thead>
            <tbody>
              {L.map((l) => {
                const s = one(l.stock_items);
                const slip = l.picking_slip_id ? slipNo.get(l.picking_slip_id) : null;
                return (
                  <tr key={l.id}>
                    <td>{l.line_no}</td>
                    <td>{l.code ?? <span className="muted small">not on list</span>}</td>
                    <td>{l.description}</td>
                    <td>{l.unit ?? ""}</td>
                    <td className="num">{Number(l.qty_required)}</td>
                    <td className="num small">{s?.current_stock ?? ""}</td>
                    <td className="small">{s ? [s.storage_location, s.bin_number].filter(Boolean).join(" · ") : ""}</td>
                    <td className="num">
                      {canCount && !l.picking_slip_id ? (
                        <input name={`count_${l.id}`} inputMode="decimal" defaultValue={has(l.qty_found) ? Number(l.qty_found) : ""} aria-label={`Found, line ${l.line_no}`} style={{ width: 80 }} />
                      ) : has(l.qty_found) ? Number(l.qty_found) : <span className="muted">—</span>}
                    </td>
                    <td className="small">{slip ? <Link href={`/app/picking/${slip.id}`}>{slip.number}</Link> : ""}</td>
                    {open && admin && (
                      <td><button className="btn ghost small" type="submit" formAction={removeLine} name="line_id" value={l.id}>Take off</button></td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {canCount && (
          <div className="row">
            <SubmitButton className="btn dark" pendingText="Saving counts…">Save counts</SubmitButton>
            <span className="small muted">0 means none found. Leave blank if not counted yet.</span>
          </div>
        )}
      </form>

      <section className="row">
        {counting && ctx.can("requests", "edit") && (
          <form action={markChecked}><input type="hidden" name="id" value={r.id} /><SubmitButton className="btn primary" pendingText="Checking…">Mark checked</SubmitButton></form>
        )}
        {counting && partReady > 0 && ctx.can("slips", "create") && (
          <form action={createPartSlip}><input type="hidden" name="id" value={r.id} /><SubmitButton className="btn dark" pendingText="Creating slip…">Create part picking slip ({partReady})</SubmitButton></form>
        )}
        {r.status === "Checked" && ctx.can("slips", "create") && (
          <form action={createSlip}><input type="hidden" name="id" value={r.id} /><SubmitButton className="btn primary" pendingText="Creating slip…">Create picking slip</SubmitButton></form>
        )}
      </section>

      {(r.status === "Checked" || r.status === "Stock Check Only") && ctx.can("requests", "edit") && (
        <form className="card form" action={stockCheckOnly} style={{ maxWidth: 640 }}>
          <input type="hidden" name="id" value={r.id} />
          <h2>{r.status === "Checked" ? "Close as stock check only" : "Reopen this request"}</h2>
          <p className="small muted">{r.status === "Checked" ? "For a request that was only ever a count: no picking slip or delivery note." : "Takes it back to Checked."}</p>
          <label className="field"><span>Reason</span><input name="reason" required /></label>
          <div><SubmitButton className="btn ghost">{r.status === "Checked" ? "Close as stock check only" : "Reopen"}</SubmitButton></div>
        </form>
      )}

      {open && admin && (
        <form className="card form" action={addLines}>
          <input type="hidden" name="id" value={r.id} />
          <h2>Add lines (Admin)</h2>
          <LineEditor />
          <div><SubmitButton className="btn dark">Add these lines</SubmitButton></div>
        </form>
      )}

      {admin && r.status !== "Cancelled" && !open && (
        <form className="card form" action={resetRequest} style={{ maxWidth: 640 }}>
          <input type="hidden" name="id" value={r.id} />
          <h2>RESET (Admin)</h2>
          <p className="small muted">
            With no picking slip standing, this takes the request back to Requested: counts cleared, lines can be added or taken off.
            With a slip standing, the lines on it are left alone and the rest are reopened for counting and part slips.
          </p>
          <label className="field"><span>Reason</span><input name="reason" required /></label>
          <div><SubmitButton className="btn ghost" pendingText="Resetting…">RESET</SubmitButton></div>
        </form>
      )}

      {r.status !== "Cancelled" && (ctx.can("requests", "cancel") || admin) && (
        <details className="card">
          <summary className="small">Cancel this request</summary>
          <form className="form" action={cancelRequest} style={{ marginTop: 12 }}>
            <input type="hidden" name="id" value={r.id} />
            <p className="small muted">Cancelled requests stay on record. Any picking slip on it must be cancelled first.</p>
            <label className="field"><span>Reason</span><input name="reason" required /></label>
            <div><SubmitButton className="btn ghost small" pendingText="Cancelling…">Cancel request</SubmitButton></div>
          </form>
        </details>
      )}
    </div>
  );
}
