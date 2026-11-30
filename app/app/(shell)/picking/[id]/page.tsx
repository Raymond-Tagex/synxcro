import Link from "next/link";
import { notFound } from "next/navigation";
import { DocStatus } from "@/components/DocStatus";
import { SignaturePad } from "@/components/SignaturePad";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { cancelSlip, convertToDeliveryNote, savePicks, signSlip, submitSlip } from "../actions";

export const metadata = { title: "Picking slip" };
const has = (v: unknown) => v !== null && v !== undefined;

export default async function SlipPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ message?: string }> }) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("slips", "view")) notFound();
  const { data: s } = await ctx.supabase
    .from("picking_slips")
    .select("*, stock_requests(id, number), deliveries!picking_slips_delivery_id_fkey(id, dn_number)")
    .eq("id", id)
    .eq("company_id", ctx.companyId)
    .maybeSingle();
  if (!s) notFound();
  const { data: lines } = await ctx.supabase.from("picking_slip_lines").select("*").eq("slip_id", id).order("line_no");
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const req = one(s.stock_requests), dn = one(s.deliveries);
  const L = (lines ?? []) as any[];
  const picking = ["Draft", "Submitted", "Partially Picked"].includes(s.status);
  const adminAmend = s.locked && ctx.canManageUsers && ["Picked", "Short"].includes(s.status);
  const canPick = (picking || adminAmend) && ctx.can("slip_lines", "edit");
  const done = L.filter((l) => has(l.qty_picked)).length;

  return (
    <div className="stack">
      <p className="small"><Link href="/app/picking">← Picking slips</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Picking slip</p>
          <h1>{s.number} <DocStatus value={s.status} /></h1>
          <p className="muted">{done} of {L.length} lines picked{s.locked ? ` · signed by ${s.picked_by}` : ""}</p>
        </div>
        <div className="row">
          <Link className="btn ghost small" href={`/print/picking/${s.id}`} target="_blank">Print slip</Link>
        </div>
      </div>
      {message && <p className="notice">{message}</p>}

      <section className="card grid cols-2 small">
        <div><span className="label">Stock request</span><div>{req ? <Link href={`/app/requests/${req.id}`}>{req.number}</Link> : "—"}</div></div>
        <div><span className="label">Site</span><div>{s.site_name ?? "—"}</div></div>
        <div><span className="label">Priority</span><div>{s.priority}</div></div>
        <div><span className="label">Needed by</span><div>{s.required_by ?? "—"}</div></div>
        {dn && <div><span className="label">Delivery note</span><div><Link href={`/app/deliver/${dn.id}`}>{dn.dn_number}</Link></div></div>}
        {s.special_instructions && <div style={{ gridColumn: "1 / -1" }}><span className="label">Instructions</span><div style={{ whiteSpace: "pre-wrap" }}>{s.special_instructions}</div></div>}
        {s.warehouse_notes && <div style={{ gridColumn: "1 / -1" }}><span className="label">Warehouse notes</span><div style={{ whiteSpace: "pre-wrap" }}>{s.warehouse_notes}</div></div>}
      </section>

      <form className="stack" action={savePicks}>
        <input type="hidden" name="id" value={s.id} />
        <div className="tablewrap">
          <table className="list">
            <thead><tr><th>#</th><th>Code</th><th>Description</th><th>Unit</th><th>Where</th><th className="num">Required</th><th className="num">Picked</th><th>Serial no.</th></tr></thead>
            <tbody>
              {L.map((l) => (
                <tr key={l.id}>
                  <td>{l.line_no}</td>
                  <td>{l.code ?? ""}</td>
                  <td>{l.description}</td>
                  <td>{l.unit ?? ""}</td>
                  <td className="small">{l.warehouse_location ?? ""}</td>
                  <td className="num">{Number(l.qty_required)}</td>
                  <td className="num">
                    {canPick ? <input name={`picked_${l.id}`} inputMode="decimal" defaultValue={has(l.qty_picked) ? Number(l.qty_picked) : ""} aria-label={`Picked, line ${l.line_no}`} style={{ width: 80 }} />
                      : has(l.qty_picked) ? <span className={Number(l.qty_picked) < Number(l.qty_required) ? "pill partial" : ""}>{Number(l.qty_picked)}</span> : <span className="muted">—</span>}
                  </td>
                  <td>{canPick ? <input name={`serial_${l.id}`} defaultValue={l.serial_number ?? ""} aria-label={`Serial number, line ${l.line_no}`} style={{ width: 140 }} /> : l.serial_number ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canPick && (
          <div className="row">
            <SubmitButton className="btn dark" pendingText="Saving…">{adminAmend ? "Save amendment (Admin)" : "Save picked quantities"}</SubmitButton>
            <span className="small muted">0 means none on the shelf. Blank means not picked yet.</span>
          </div>
        )}
      </form>

      <section className="row">
        {s.status === "Draft" && ctx.can("slips", "edit") && (
          <form action={submitSlip}><input type="hidden" name="id" value={s.id} /><SubmitButton className="btn primary">Send to warehouse</SubmitButton></form>
        )}
        {s.locked && ["Picked", "Short"].includes(s.status) && ctx.can("deliveries", "create") && (
          <form action={convertToDeliveryNote}><input type="hidden" name="id" value={s.id} /><SubmitButton className="btn primary" pendingText="Creating delivery note…">Create delivery note</SubmitButton></form>
        )}
      </section>

      {picking && !s.locked && ctx.can("slips", "edit") && (
        <form className="card form" action={signSlip} style={{ maxWidth: 640 }}>
          <input type="hidden" name="id" value={s.id} />
          <h2>Warehouse sign-off</h2>
          <p className="small muted">Signing confirms the materials were physically picked and checked. Every line needs a picked quantity. After signing, quantities are locked.</p>
          <label className="field"><span>Picked by</span><input name="picked_by" required defaultValue={ctx.fullName ?? ""} /></label>
          <SignaturePad />
          <div><SubmitButton pendingText="Signing…">Sign picking slip</SubmitButton></div>
        </form>
      )}

      {!["Cancelled", "Converted To Delivery Note"].includes(s.status) && (ctx.can("slips", "cancel") || ctx.canManageUsers) && (
        <details className="card">
          <summary className="small">Cancel this picking slip</summary>
          <form className="form" action={cancelSlip} style={{ marginTop: 12 }}>
            <input type="hidden" name="id" value={s.id} />
            <p className="small muted">The slip stays on record and its request lines become free for a new slip.</p>
            <label className="field"><span>Reason</span><input name="reason" required /></label>
            <div><SubmitButton className="btn ghost small" pendingText="Cancelling…">Cancel slip</SubmitButton></div>
          </form>
        </details>
      )}
    </div>
  );
}
