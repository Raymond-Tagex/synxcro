import Link from "next/link";
import { notFound } from "next/navigation";
import { ReturnUpload } from "@/components/ReturnUpload";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { RETURNABLE_DN, RETURN_REASONS } from "@/lib/warehouse/returns";
import { loadReturnable } from "@/lib/warehouse/returns-data";
import { createReturn } from "../actions";

export const metadata = { title: "Raise a stock return" };

export default async function NewReturnPage({ searchParams }: { searchParams: Promise<{ dn?: string; message?: string }> }) {
  const { dn, message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("returns", "create")) notFound();
  const found = dn ? await loadReturnable(ctx, dn) : null;

  // Step 1: choose the delivery note the stock came back from.
  if (!found) {
    const { data } = await ctx.supabase
      .from("deliveries")
      .select("id, dn_number, status, site_name, received_date, sites(name)")
      .eq("company_id", ctx.companyId)
      .in("status", RETURNABLE_DN as unknown as string[])
      .order("received_date", { ascending: false, nullsFirst: false })
      .limit(300);
    const notes = (data ?? []) as any[];
    return (
      <div className="stack" style={{ maxWidth: 760 }}>
        <p className="small"><Link href="/app/returns">← Stock returns</Link></p>
        <div className="pagehead"><div><p className="label">Warehouse</p><h1>Raise a stock return</h1></div></div>
        {message && <p className="notice">{message}</p>}
        <form className="card form" action="/app/returns/new">
          <label className="field">
            <span>Delivery note the stock came back from</span>
            <select name="dn" required defaultValue="">
              <option value="" disabled>Choose a delivery note</option>
              {notes.map((n) => {
                const site = Array.isArray(n.sites) ? n.sites[0] : n.sites;
                return <option key={n.id} value={n.id}>{n.dn_number} · {site?.name ?? n.site_name ?? "No site"} · {n.status}</option>;
              })}
            </select>
          </label>
          <p className="small muted">Only notes that reached site are listed: {RETURNABLE_DN.join(", ")}.</p>
          <div><button className="btn primary" type="submit">Next</button></div>
        </form>
      </div>
    );
  }

  const { note, lines } = found;
  const site = Array.isArray(note.sites) ? note.sites[0] : note.sites;
  const ok = (RETURNABLE_DN as readonly string[]).includes(note.status);
  const anyLeft = lines.some((l) => l.left > 0);

  return (
    <div className="stack">
      <p className="small"><Link href={`/app/deliver/${note.id}`}>← {note.dn_number}</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Raise a stock return</p>
          <h1>Against {note.dn_number}</h1>
          <p className="muted">{site?.name ?? note.site_name ?? "No site"} · {note.status}</p>
        </div>
      </div>
      {message && <p className="notice">{message}</p>}
      {!ok ? (
        <p className="notice">{note.dn_number} is {note.status}. Stock is returned against a note that reached site: {RETURNABLE_DN.join(", ")}.</p>
      ) : !anyLeft ? (
        <p className="notice">Everything delivered on {note.dn_number} is already on other returns. Nothing is left to return.</p>
      ) : (
        <>
        <ReturnUpload
          lines={lines.map((l) => ({ id: l.id, code: l.code, description: l.description, left: l.left }))}
          templateHref={`/api/returns/template?dn=${note.id}`}
        />
        <form action={createReturn} className="stack">
          <input type="hidden" name="delivery_id" value={note.id} />
          <p className="small muted">The SRN number is issued when you save. Enter what is coming back on each line; leave a line blank if none of it is.</p>
          <div className="tablewrap">
            <table className="list">
              <thead><tr><th>#</th><th>Item</th><th className="num">Delivered</th><th className="num">On other returns</th><th className="num">Left</th><th>Returning</th><th>Note</th></tr></thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={l.id}>
                    <td>{i + 1}</td>
                    <td>{l.code ? <strong>{l.code} </strong> : null}{l.description}{l.unit ? <span className="muted"> · {l.unit}</span> : null}{l.serial_number ? <div className="small muted">S/N {l.serial_number}</div> : null}</td>
                    <td className="num">{l.delivered}</td>
                    <td className="num">{l.returned || "—"}</td>
                    <td className="num">{l.left}</td>
                    <td>
                      {l.left > 0 ? (
                        <input name={`qty_${l.id}`} inputMode="decimal" style={{ width: 90 }} aria-label={`Quantity returning, line ${i + 1}`} />
                      ) : (
                        <span className="muted small">Nothing left</span>
                      )}
                    </td>
                    <td>{l.left > 0 && <input name={`note_${l.id}`} style={{ minWidth: 140 }} aria-label={`Note, line ${i + 1}`} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card form">
            <div className="grid cols-2">
              <label className="field">
                <span>Why is it coming back?</span>
                <select name="reason" required defaultValue="">
                  <option value="" disabled>Choose a reason</option>
                  {RETURN_REASONS.map((r) => <option key={r}>{r}</option>)}
                </select>
              </label>
              <label className="field"><span>Who brought it back</span><input name="returned_by" required minLength={2} /></label>
            </div>
            <label className="field"><span>Notes (optional)</span><textarea name="notes" rows={2} /></label>
            <div><SubmitButton pendingText="Raising return…">Raise return</SubmitButton></div>
          </div>
        </form>
        </>
      )}
    </div>
  );
}
