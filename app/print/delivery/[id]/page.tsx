import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { Wordmark } from "@/components/Wordmark";
import { getContext } from "@/lib/company";
import { COPIES, ROLES, signaturesByRole } from "@/lib/warehouse/delivery";
import { recordDeliveryPrint } from "@/app/app/(shell)/deliver/actions";

export const metadata = { title: "Delivery note" };

/**
 * The delivery note in three copies, one per page, as the Tagex app prints it: Warehouse (green),
 * Procurement (purple) and Installer (orange). Each copy carries its label in words, not colour alone.
 */
export default async function DeliveryNote({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, companyName, can, hidden } = await getContext();
  if (!can("deliveries", "view")) notFound();

  const { data } = await supabase
    .from("deliveries")
    .select(
      "id, dn_number, reference, status, planned_date, driver, vehicle_reg, notes, created_at, site_name, transfer_ref, reprint_count, received_date, receiver_name, sites(name, address, clients(name)), picking_slips!picking_slip_id(number), delivery_items(id, line_no, code, unit, serial_number, description, quantity, delivered_quantity, variance_reason, variance_note), signoffs(role, received_by, company, position, signature, notes, signed_at, replaced_at)",
    )
    .eq("id", id)
    .maybeSingle();
  if (!data) notFound();

  const d = data as any;
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const site = one(d.sites);
  const client = site ? one(site.clients) : null;
  const slip = one(d.picking_slips);
  const signed = signaturesByRole(d.signoffs);
  const items = ((d.delivery_items ?? []) as any[]).sort((a, b) => (a.line_no ?? 0) - (b.line_no ?? 0));
  const reprint = Number(d.reprint_count ?? 0) > 0;
  const date = (iso: string | null) =>
    iso ? new Date(iso.length === 10 ? iso + "T00:00:00" : iso).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" }) : "Not set";
  const when = (iso: string) => new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" });
  const record = recordDeliveryPrint.bind(null, d.id);

  return (
    <main className="on-light">
      <div className="noprint row" style={{ justifyContent: "center" }}>
        <Link className="btn ghost" href={`/app/deliver/${d.id}`}>← Back to delivery</Link>
        <PrintButton label="Print 3 copies or save as PDF" onPrint={record} />
      </div>
      {COPIES.map((copy) => (
        <article key={copy.key} className="doc dn-copy">
          <div className="copy-banner" style={{ background: copy.tint, color: copy.hex, borderColor: copy.hex }}>
            <strong>{copy.label}</strong>
            {reprint && <strong>REPRINT</strong>}
          </div>
          <header>
            <div className="stack" style={{ gap: 6 }}>
              <p className="label">Delivery note</p>
              <h1 style={{ fontSize: 28 }}>{d.dn_number || d.reference || "Delivery"}</h1>
              <p className="muted small">{d.status}</p>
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
            <div><span className="label">Delivery date</span><div>{date(d.received_date ?? d.planned_date)}</div></div>
            <div><span className="label">Site</span><div>{site?.name ?? d.site_name ?? "—"}</div></div>
            <div><span className="label">Address</span><div>{hidden("clients", "address") ? "—" : site?.address ?? "—"}</div></div>
            {!hidden("deliveries", "driver") && <div><span className="label">Vehicle / driver</span><div>{[d.vehicle_reg, d.driver].filter(Boolean).join(" · ") || "—"}</div></div>}
            <div><span className="label">Picking slip / transfer ref</span><div>{[slip?.number, d.transfer_ref].filter(Boolean).join(" · ") || "—"}</div></div>
          </div>

          <table>
            <thead>
              <tr><th>#</th><th>Item</th><th className="num">Sent</th><th className="num">Received</th><th>Variance</th></tr>
            </thead>
            <tbody>
              {items.length === 0 && <tr><td colSpan={5} className="muted">No items listed.</td></tr>}
              {items.map((it, i) => {
                const diff = it.delivered_quantity !== null ? Number(it.delivered_quantity) - Number(it.quantity) : null;
                return (
                  <tr key={it.id}>
                    <td className="num">{i + 1}</td>
                    <td>{it.code ? <strong>{it.code} </strong> : null}{it.description}{it.unit ? <span className="muted"> · {it.unit}</span> : null}{it.serial_number ? <div className="small muted">S/N {it.serial_number}</div> : null}</td>
                    <td className="num">{it.quantity}</td>
                    <td className="num">{it.delivered_quantity ?? ""}</td>
                    <td className="small">{diff ? `${diff > 0 ? "+" : ""}${diff} ${it.variance_reason ?? ""}${it.variance_note ? ` · ${it.variance_note}` : ""}` : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {d.notes && !hidden("deliveries", "notes") && <p className="small" style={{ whiteSpace: "pre-line" }}><strong>Notes:</strong> {d.notes}</p>}

          <div className="sig3">
            {ROLES.map((role) => {
              const s = signed[role];
              return (
                <div key={role} className="sigbox stack" style={{ gap: 4 }}>
                  <span className="label">{role}</span>
                  {s ? (
                    <>
                      <strong>{s.received_by}</strong>
                      {(s.company || s.position) && <span className="small">{[s.company, s.position].filter(Boolean).join(" · ")}</span>}
                      {s.signature && <img src={s.signature} alt={`Signature of ${s.received_by}`} style={{ maxWidth: "100%", maxHeight: 70 }} />}
                      <span className="small muted">{when(s.signed_at)}</span>
                    </>
                  ) : (
                    <span className="small muted">Name, signature and date</span>
                  )}
                </div>
              );
            })}
          </div>
          <p className="small muted" style={{ marginTop: 16 }}>Generated by SYNxCRO · {new Date().toLocaleDateString("en-ZA")}</p>
        </article>
      ))}
    </main>
  );
}
