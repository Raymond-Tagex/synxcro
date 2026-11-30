import Link from "next/link";
import { notFound } from "next/navigation";
import { SignaturePad } from "@/components/SignaturePad";
import { DocStatus } from "@/components/DocStatus";
import { SubmitButton } from "@/components/SubmitButton";
import { formatDate, getContext } from "@/lib/company";
import { AWAITING_CLOSE, CANCELLABLE, DECLARATIONS, ROLES, VARIANCE_REASONS, signaturesByRole, type SignRole } from "@/lib/warehouse/delivery";
import { RETURNABLE_DN, rand } from "@/lib/warehouse/returns";
import { cancelDelivery, closeDelivery, saveTransferRef, signDelivery } from "../actions";

export const metadata = { title: "Delivery" };

const when = (iso: string) => new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" });

export default async function DeliveryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ message?: string }>;
}) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  const { supabase, can, hidden } = ctx;
  const { data: d } = await supabase
    .from("deliveries")
    .select(
      "*, sites(name, address), picking_slips!picking_slip_id(id, number), delivery_items(id, line_no, code, unit, serial_number, description, quantity, delivered_quantity, variance_reason, variance_note), signoffs(id, role, received_by, company, position, vehicle_reg, signature, declaration, notes, signed_at, replaced_at)",
    )
    .eq("id", id)
    .maybeSingle();
  if (!d) notFound();

  const row = d as any;
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const site = one(row.sites);
  const slip = one(row.picking_slips);
  const signed = signaturesByRole(row.signoffs);
  const items = ((row.delivery_items ?? []) as any[]).sort((a, b) => (a.line_no ?? 0) - (b.line_no ?? 0));
  const status: string = row.status;
  const live = !["Cancelled", "Closed", "Rejected"].includes(status);
  const canSign = can("signoffs", "create") && live;
  const canEdit = can("deliveries", "edit");
  const hideDriver = hidden("deliveries", "driver");
  const hideNotes = hidden("deliveries", "notes");

  // Which roles may sign now, and which form opens first: the first still to sign, in signing order.
  const mayRole: Record<SignRole, boolean> = {
    Warehouse: canSign && !signed.Warehouse,
    Driver: canSign && !signed.Driver && ["Draft", "Ready for Delivery"].includes(status),
    "Site Installer": canSign && !signed["Site Installer"] && ["Ready for Delivery", "Out for Delivery"].includes(status),
  };
  const firstOpen = ROLES.find((r) => mayRole[r]);
  const missing = ROLES.filter((r) => !signed[r]);
  const anyVariance = items.some((it) => it.delivered_quantity !== null && Number(it.delivered_quantity) !== Number(it.quantity));
  // Stock that came back from site against this note.
  const canSeeReturns = can("returns", "view");
  const { data: returnRows } = canSeeReturns
    ? await supabase.from("stock_returns").select("id, number, status, reason, credit_value, submitted_at").eq("delivery_id", row.id).order("submitted_at")
    : { data: [] as any[] };
  const returns = (returnRows ?? []) as any[];
  const mayReturn = can("returns", "create") && (RETURNABLE_DN as readonly string[]).includes(status);

  return (
    <div className="stack">
      <p className="small"><Link href="/app/deliver">← All deliveries</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Delivery note · {formatDate(row.planned_date)}</p>
          <h1>{row.dn_number || row.reference || "Delivery"} <DocStatus value={status} /></h1>
          <p className="muted">
            {site?.name ?? row.site_name ?? "No site"}
            {site?.address && !hidden("clients", "address") ? " · " + site.address : ""}
          </p>
        </div>
        <div className="row">
          <a className="btn ghost small" href={`/print/delivery/${row.id}`}>Print note (3 copies)</a>
        </div>
      </div>
      {message && <p className="notice">{message}</p>}

      <section className="card">
        <div className="grid cols-3 small">
          <div><span className="label">Picking slip</span><div>{slip ? <Link href={`/app/picking/${slip.id}`}>{slip.number}</Link> : "—"}</div></div>
          {!hideDriver && <div><span className="label">Driver / vehicle</span><div>{[row.driver, row.vehicle_reg, row.driver_phone].filter(Boolean).join(" · ") || "—"}</div></div>}
          <div><span className="label">Issued by</span><div>{row.warehouse_controller ?? "—"}</div></div>
          <div><span className="label">Received by</span><div>{row.receiver_name ? `${row.receiver_name}${row.received_date ? " · " + formatDate(row.received_date) : ""}` : "Not yet (proof of delivery outstanding)"}</div></div>
          <div><span className="label">Printed</span><div>{row.reprint_count ? `${row.reprint_count} time${row.reprint_count === 1 ? "" : "s"}` : "Not yet"}</div></div>
          <div>
            <span className="label">Transfer reference</span>
            {canEdit && live ? (
              <form action={saveTransferRef} className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                <input type="hidden" name="id" value={row.id} />
                <input name="transfer_ref" defaultValue={row.transfer_ref ?? ""} aria-label="Transfer reference" placeholder="From the stock system" style={{ minWidth: 0 }} />
                <SubmitButton className="btn ghost small" pendingText="Saving…">Save</SubmitButton>
              </form>
            ) : (
              <div>{row.transfer_ref ?? "—"}</div>
            )}
          </div>
        </div>
      </section>
      {row.notes && !hideNotes && <p className="notice" style={{ whiteSpace: "pre-line" }}>{row.notes}</p>}

      <div className="tablewrap">
        <table className="list">
          <thead>
            <tr><th>#</th><th>Item</th><th className="num">Sent</th><th className="num">Received</th><th>Variance</th></tr>
          </thead>
          <tbody>
            {items.length === 0 && <tr><td colSpan={5} className="muted">No items listed.</td></tr>}
            {items.map((it, i) => {
              const diff = it.delivered_quantity !== null ? Number(it.delivered_quantity) - Number(it.quantity) : null;
              return (
                <tr key={it.id}>
                  <td>{i + 1}</td>
                  <td>{it.code ? <strong>{it.code} </strong> : null}{it.description}{it.unit ? <span className="muted"> · {it.unit}</span> : null}{it.serial_number ? <div className="small muted">S/N {it.serial_number}</div> : null}</td>
                  <td className="num">{it.quantity}</td>
                  <td className="num">{it.delivered_quantity ?? "—"}</td>
                  <td>
                    {diff === null ? <span className="muted">Not received yet</span> : diff === 0 ? "None" : <><strong>{diff > 0 ? `+${diff}` : diff}</strong> · {it.variance_reason}</>}
                    {it.variance_note ? <div className="small muted">{it.variance_note}</div> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section className="stack">
        <h2>Signatures</h2>
        <div className="grid cols-3">
          {ROLES.map((role) => {
            const s = signed[role];
            return (
              <div key={role} className="card stack" style={{ gap: 6 }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <strong>{role}</strong>
                  <span className={`pill ${s ? "done" : "pending"}`}>{s ? "Signed" : "Not signed"}</span>
                </div>
                {s ? (
                  <>
                    <span>{s.received_by}{s.company ? ` · ${s.company}` : ""}{s.position ? ` · ${s.position}` : ""}</span>
                    {s.vehicle_reg && !hideDriver && <span className="small muted">Vehicle {s.vehicle_reg}</span>}
                    {s.signature && <img src={s.signature} alt={`Signature of ${s.received_by}`} style={{ maxWidth: "100%", maxHeight: 90, background: "#fff", borderRadius: 8, border: "1px solid var(--line)" }} />}
                    <span className="small muted">{when(s.signed_at)}</span>
                    {s.notes && <span className="small">{s.notes}</span>}
                  </>
                ) : (
                  <span className="small muted">
                    {role === "Warehouse" ? "Who issued the stock." : role === "Driver" ? "Signs to take the note out for delivery." : "Signs for what arrived on site."}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {ROLES.filter((r) => mayRole[r]).map((role) => (
          <details key={role} className="card" open={role === firstOpen}>
            <summary><strong>Sign as {role}</strong></summary>
            <form action={signDelivery} className="stack" style={{ marginTop: 12 }}>
              <input type="hidden" name="id" value={row.id} />
              <input type="hidden" name="role" value={role} />

              {role === "Site Installer" && (
                <div className="stack" style={{ gap: 6 }}>
                  <p className="small muted">Enter what arrived on every line (0 if none). Where it differs from what was sent, give a reason.</p>
                  <div className="tablewrap">
                    <table className="list">
                      <thead><tr><th>#</th><th>Item</th><th className="num">Sent</th><th>Received</th><th>Reason if different</th><th>Note</th></tr></thead>
                      <tbody>
                        {items.map((it, i) => (
                          <tr key={it.id}>
                            <td>{i + 1}</td>
                            <td>{it.code ? <strong>{it.code} </strong> : null}{it.description}</td>
                            <td className="num">{it.quantity}</td>
                            <td><input name={`received_${it.id}`} inputMode="decimal" defaultValue={it.quantity} style={{ width: 90 }} aria-label={`Received, line ${i + 1}`} /></td>
                            <td>
                              <select name={`reason_${it.id}`} defaultValue="" aria-label={`Variance reason, line ${i + 1}`}>
                                <option value="">—</option>
                                {VARIANCE_REASONS.map((r) => <option key={r}>{r}</option>)}
                              </select>
                            </td>
                            <td><input name={`vnote_${it.id}`} aria-label={`Variance note, line ${i + 1}`} style={{ minWidth: 140 }} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="grid cols-2">
                <label className="field"><span>Name</span><input name="person_name" required autoComplete="name" defaultValue={role === "Warehouse" ? ctx.fullName ?? "" : ""} /></label>
                {role === "Driver" ? (
                  <>
                    <label className="field"><span>Vehicle registration</span><input name="vehicle_reg" required /></label>
                    <label className="field"><span>Contact number (optional)</span><input name="driver_phone" inputMode="tel" /></label>
                  </>
                ) : (
                  <>
                    <label className="field"><span>Company{role === "Site Installer" ? "" : " (optional)"}</span><input name="company" required={role === "Site Installer"} defaultValue={role === "Warehouse" ? ctx.companyName : ""} /></label>
                    <label className="field"><span>Position (optional)</span><input name="position" /></label>
                  </>
                )}
              </div>
              <SignaturePad />
              {role === "Site Installer" && <label className="field"><span>Notes (damage, shortages)</span><textarea name="notes" rows={2} /></label>}
              <label className="row" style={{ alignItems: "flex-start", gap: 8, flexWrap: "nowrap" }}>
                <input type="checkbox" name="confirm" required style={{ width: 22, height: 22, flex: "none" }} />
                <span className="small">{DECLARATIONS[role]}</span>
              </label>
              <div><SubmitButton className="btn primary" pendingText="Signing…">Sign as {role}</SubmitButton></div>
            </form>
          </details>
        ))}
        {!canSign && live && missing.length > 0 && <p className="small muted">Your role can't sign delivery notes.</p>}
      </section>

      {canSeeReturns && (returns.length > 0 || mayReturn) && (
        <section className="card stack" style={{ gap: 8 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2>Stock returns</h2>
            {mayReturn && <Link className="btn ghost small" href={`/app/returns/new?dn=${row.id}`}>Raise a return</Link>}
          </div>
          {returns.length === 0 ? (
            <p className="small muted">Nothing has come back against this note.</p>
          ) : (
            returns.map((rt) => (
              <div key={rt.id} className="row" style={{ justifyContent: "space-between" }}>
                <span><Link href={`/app/returns/${rt.id}`}><strong>{rt.number}</strong></Link> · {rt.reason}{rt.status === "Received" || rt.status === "Closed" ? ` · credit ${rand(rt.credit_value)}` : ""}</span>
                <DocStatus value={rt.status} />
              </div>
            ))
          )}
        </section>
      )}

      {canEdit && AWAITING_CLOSE.includes(status as any) && (
        <section className="card stack">
          <h2>Close</h2>
          {anyVariance && <p className="small">This note was partly delivered. Check the variances above before closing.</p>}
          {missing.length === 0 ? (
            <form action={closeDelivery}>
              <input type="hidden" name="id" value={row.id} />
              <SubmitButton className="btn dark" pendingText="Closing…">Close delivery note</SubmitButton>
            </form>
          ) : (
            <>
              <p className="small">Still to sign: <strong>{missing.join(", ")}</strong>. A note closes once all three have signed.</p>
              {ctx.canManageUsers && (
                <form action={closeDelivery} className="stack" style={{ gap: 8 }}>
                  <input type="hidden" name="id" value={row.id} />
                  <input type="hidden" name="force" value="1" />
                  <label className="field"><span>Admin: close without {missing.join(", ")}. Why? (kept on the note)</span><input name="reason" required minLength={6} /></label>
                  <div><SubmitButton className="btn ghost" pendingText="Closing…">Close without signature (Admin)</SubmitButton></div>
                </form>
              )}
            </>
          )}
        </section>
      )}
      {status === "Closed" && (
        <p className="notice">
          Closed {row.closed_at ? when(row.closed_at) : ""}{row.closed_by ? ` by ${row.closed_by}` : ""}.
          {row.close_override_reason ? ` ${row.close_override_reason}` : ""}
        </p>
      )}
      {status === "Cancelled" && <p className="notice error">Cancelled{row.cancelled_at ? ` ${when(row.cancelled_at)}` : ""}: {row.cancel_reason}</p>}

      {canEdit && CANCELLABLE.includes(status as any) && (
        <details className="card">
          <summary>Cancel this delivery note</summary>
          <form action={cancelDelivery} className="stack" style={{ marginTop: 12, gap: 8 }}>
            <input type="hidden" name="id" value={row.id} />
            <label className="field"><span>Reason</span><input name="reason" required minLength={3} /></label>
            <div><SubmitButton className="btn ghost" pendingText="Cancelling…">Cancel delivery note</SubmitButton></div>
          </form>
        </details>
      )}
    </div>
  );
}
