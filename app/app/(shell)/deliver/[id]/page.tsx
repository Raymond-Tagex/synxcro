import Link from "next/link";
import { notFound } from "next/navigation";
import { SignaturePad } from "@/components/SignaturePad";
import { Status } from "@/components/Status";
import { formatDate, getContext } from "@/lib/company";
import { dispatchDelivery, signOffDelivery } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "Delivery" };

export default async function DeliveryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ message?: string }>;
}) {
  const { id } = await params;
  const { message } = await searchParams;
  const { supabase, can, hidden } = await getContext();
  const { data: d } = await supabase
    .from("deliveries")
    .select("id, dn_number, reference, status, planned_date, driver, notes, site_name, sites(name, address), delivery_items(id, line_no, code, unit, serial_number, description, quantity, delivered_quantity), signoffs(received_by, signature, notes, signed_at)")
    .eq("id", id)
    .maybeSingle();
  if (!d) notFound();

  const row = d as any;
  const site = Array.isArray(row.sites) ? row.sites[0] : row.sites;
  const signoff = Array.isArray(row.signoffs) ? row.signoffs[0] : row.signoffs;
  const items = ((row.delivery_items ?? []) as any[]).sort((a, b) => (a.line_no ?? 0) - (b.line_no ?? 0));
  const open = !signoff && can("signoffs", "create");
  const hideDriver = hidden("deliveries", "driver");
  const hideNotes = hidden("deliveries", "notes");

  return (
    <div className="stack">
      <p className="small"><Link href="/app/deliver">← All deliveries</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Delivery · {formatDate(row.planned_date)}</p>
          <h1>{row.dn_number || row.reference || "Delivery"}</h1>
          <p className="muted">{site?.name ?? row.site_name ?? "No site"}{site?.address ? " · " + site.address : ""}{row.driver && !hideDriver ? " · Driver: " + row.driver : ""}</p>
        </div>
        <div className="row">
          <a className="btn ghost small" href={`/print/delivery/${row.id}`}>Delivery note (PDF)</a>
          <Status value={row.status} />
          {row.status === "pending" && can("deliveries", "edit") && (
            <form action={dispatchDelivery}>
              <input type="hidden" name="id" value={row.id} />
              <SubmitButton className="btn dark small">Mark dispatched</SubmitButton>
            </form>
          )}
        </div>
      </div>
      {message && <p className="notice error">{message}</p>}
      {row.notes && !hideNotes && <p className="notice">{row.notes}</p>}

      <form className="stack" action={signOffDelivery}>
        <input type="hidden" name="id" value={row.id} />
        <div className="tablewrap">
          <table className="list">
            <thead><tr><th>Item</th><th>Sent</th><th>Received</th></tr></thead>
            <tbody>
              {items.length === 0 && <tr><td colSpan={3} className="muted">No items listed.</td></tr>}
              {items.map((it) => (
                <tr key={it.id}>
                  <td>{it.code ? <strong>{it.code} </strong> : null}{it.description}{it.unit ? <span className="muted"> · {it.unit}</span> : null}{it.serial_number ? <div className="small muted">S/N {it.serial_number}</div> : null}</td>
                  <td className="num">{it.quantity}</td>
                  <td className="num">
                    {open ? (
                      <input name={`delivered_${it.id}`} type="number" min={0} step="any" defaultValue={it.quantity} style={{ width: 110 }} aria-label={`Received quantity of ${it.description}`} />
                    ) : (
                      it.delivered_quantity ?? "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {signoff ? (
          <section className="card stack">
            <div className="row"><span className="pill synced">Signed off</span><span className="muted small">{new Date(signoff.signed_at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg" })}</span></div>
            <p>Received by <strong>{signoff.received_by}</strong></p>
            {signoff.signature && <img src={signoff.signature} alt={`Signature of ${signoff.received_by}`} style={{ maxWidth: 360, background: "#fff", borderRadius: 10, border: "1px solid var(--line)" }} />}
            {signoff.notes && <p className="muted">{signoff.notes}</p>}
          </section>
        ) : open ? (
          <section className="card stack">
            <h2>Sign off on site</h2>
            <label className="field"><span>Received by</span><input name="received_by" required autoComplete="name" /></label>
            <SignaturePad />
            <label className="field"><span>Notes (damage, shortages)</span><textarea name="notes" rows={2} /></label>
            <div><SubmitButton className="btn primary">Sign off delivery</SubmitButton></div>
          </section>
        ) : null}
      </form>
    </div>
  );
}
