import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { Wordmark } from "@/components/Wordmark";
import { getContext } from "@/lib/company";

export const metadata = { title: "Delivery note" };

const STATUS: Record<string, string> = {
  pending: "Pending",
  dispatched: "Dispatched",
  delivered: "Delivered and signed off",
  partial: "Partly delivered",
  failed: "Failed",
};

export default async function DeliveryNote({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, companyName, can, hidden } = await getContext();
  if (!can("deliveries", "view")) notFound();

  const { data } = await supabase
    .from("deliveries")
    .select("id, dn_number, reference, status, planned_date, driver, notes, created_at, site_name, sites(name, address, clients(name)), delivery_items(id, line_no, code, unit, serial_number, description, quantity, delivered_quantity), signoffs(received_by, signature, notes, signed_at)")
    .eq("id", id)
    .maybeSingle();
  if (!data) notFound();

  const d = data as any;
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const site = one(d.sites);
  const client = site ? one(site.clients) : null;
  const signoff = one(d.signoffs);
  const items = ((d.delivery_items ?? []) as any[]).sort((a, b) => (a.line_no ?? 0) - (b.line_no ?? 0));
  const date = (iso: string | null) =>
    iso ? new Date(iso.length === 10 ? iso + "T00:00:00" : iso).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" }) : "Not set";

  return (
    <main className="on-light">
      <div className="noprint row" style={{ justifyContent: "center" }}>
        <Link className="btn ghost" href={`/app/deliver/${d.id}`}>← Back to delivery</Link>
        <PrintButton />
      </div>
      <article className="doc">
        <header>
          <div className="stack" style={{ gap: 6 }}>
            <p className="label">Delivery note</p>
            <h1 style={{ fontSize: 28 }}>{d.dn_number || d.reference || "Delivery"}</h1>
            <p className="muted small">{STATUS[d.status] ?? d.status}</p>
          </div>
          <div style={{ textAlign: "right" }} className="stack">
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <img src="/mark.svg" alt="" width={28} height={28} />
              <Wordmark size={20} />
            </div>
            <strong>{companyName}</strong>
          </div>
        </header>

        <div className="meta small">
          <div><span className="label">Client</span><div>{client?.name ?? "—"}</div></div>
          <div><span className="label">Delivery date</span><div>{date(d.planned_date)}</div></div>
          <div><span className="label">Site</span><div>{site?.name ?? d.site_name ?? "—"}</div></div>
          <div><span className="label">Address</span><div>{hidden("clients", "address") ? "—" : site?.address ?? "—"}</div></div>
          {!hidden("deliveries", "driver") && <div><span className="label">Vehicle / driver</span><div>{d.driver ?? "—"}</div></div>}
        </div>

        <table>
          <thead>
            <tr><th>#</th><th>Item</th><th className="num">Sent</th><th className="num">Received</th></tr>
          </thead>
          <tbody>
            {items.length === 0 && <tr><td colSpan={4} className="muted">No items listed.</td></tr>}
            {items.map((it, i) => (
              <tr key={it.id}>
                <td className="num">{i + 1}</td>
                <td>{it.code ? <strong>{it.code} </strong> : null}{it.description}{it.unit ? <span className="muted"> · {it.unit}</span> : null}{it.serial_number ? <div className="small muted">S/N {it.serial_number}</div> : null}</td>
                <td className="num">{it.quantity}</td>
                <td className="num">{it.delivered_quantity ?? (signoff ? "—" : "")}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {d.notes && !hidden("deliveries", "notes") && <p className="small"><strong>Notes:</strong> {d.notes}</p>}

        <div className="grid cols-2" style={{ marginTop: 24 }}>
          <div className="sigbox stack" style={{ gap: 6 }}>
            <span className="label">Received by</span>
            {signoff ? (
              <>
                <strong>{signoff.received_by}</strong>
                {signoff.signature && <img src={signoff.signature} alt={`Signature of ${signoff.received_by}`} style={{ maxWidth: 260, maxHeight: 100 }} />}
                <span className="small muted">
                  Signed {new Date(signoff.signed_at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg" })}
                </span>
                {signoff.notes && <span className="small">{signoff.notes}</span>}
              </>
            ) : (
              <span className="small muted">Name, signature and date</span>
            )}
          </div>
          <div className="sigbox stack" style={{ gap: 6 }}>
            <span className="label">Issued by</span>
            <span className="small muted">{companyName}</span>
          </div>
        </div>
        <p className="small muted" style={{ marginTop: 24 }}>Generated by SYNxCRO · {new Date().toLocaleDateString("en-ZA")}</p>
      </article>
    </main>
  );
}
