import { notFound } from "next/navigation";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { createSupplier, updateSupplier } from "./actions";

export const metadata = { title: "Suppliers" };

function Fields({ s }: { s?: any }) {
  return (
    <>
      <div className="grid cols-3">
        <label className="field"><span>Name</span><input name="name" required minLength={2} defaultValue={s?.name ?? ""} /></label>
        <label className="field"><span>Short code (for order numbers)</span><input name="code" maxLength={8} defaultValue={s?.code ?? ""} placeholder="e.g. ROM" /></label>
        <label className="field"><span>VAT number</span><input name="vat_number" defaultValue={s?.vat_number ?? ""} /></label>
        <label className="field"><span>Contact person</span><input name="contact_name" defaultValue={s?.contact_name ?? ""} /></label>
        <label className="field"><span>Email</span><input name="email" type="email" defaultValue={s?.email ?? ""} /></label>
        <label className="field"><span>Phone</span><input name="phone" inputMode="tel" defaultValue={s?.phone ?? ""} /></label>
      </div>
      <label className="field"><span>Address</span><input name="address" defaultValue={s?.address ?? ""} /></label>
      <label className="field"><span>Notes</span><input name="notes" defaultValue={s?.notes ?? ""} /></label>
    </>
  );
}

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ message?: string; show?: string }> }) {
  const { message, show } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("suppliers", "view")) notFound();
  let query = ctx.supabase.from("suppliers").select("*").eq("company_id", ctx.companyId).order("name");
  if (show !== "all") query = query.eq("active", true);
  const { data } = await query;
  const rows = (data ?? []) as any[];
  const canEdit = ctx.can("suppliers", "edit");

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">BOM</p>
          <h1>Suppliers</h1>
          <p className="muted">Who quotes on BOMs. A supplier is retired, never deleted, so old quotes still name it.</p>
        </div>
        <a className="btn ghost small" href={show === "all" ? "/app/suppliers" : "/app/suppliers?show=all"}>{show === "all" ? "Active only" : "Show retired too"}</a>
      </div>
      {message && <p className="notice">{message}</p>}

      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>Supplier</th><th>Code</th><th>Contact</th><th>Email / phone</th><th>Status</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={5} className="muted">No suppliers yet. Add the first one below.</td></tr>}
            {rows.map((s) => (
              <tr key={s.id}>
                <td>
                  <strong>{s.name}</strong>
                  {canEdit && (
                    <details>
                      <summary className="small">Edit</summary>
                      <form action={updateSupplier} className="form" style={{ marginTop: 8 }}>
                        <input type="hidden" name="id" value={s.id} />
                        <Fields s={s} />
                        <label className="row" style={{ gap: 8 }}><input type="checkbox" name="active" defaultChecked={s.active} style={{ width: 22, height: 22 }} /> <span>Active (untick to retire)</span></label>
                        <div><SubmitButton pendingText="Saving…">Save supplier</SubmitButton></div>
                      </form>
                    </details>
                  )}
                </td>
                <td>{s.code ?? "—"}</td>
                <td>{s.contact_name ?? "—"}</td>
                <td>{[s.email, s.phone].filter(Boolean).join(" · ") || "—"}</td>
                <td><span className={`pill ${s.active ? "done" : "cancelled"}`}>{s.active ? "Active" : "Retired"}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {ctx.can("suppliers", "create") && (
        <section className="card stack">
          <h2>Add a supplier</h2>
          <form action={createSupplier} className="form">
            <Fields />
            <div><SubmitButton pendingText="Adding…">Add supplier</SubmitButton></div>
          </form>
        </section>
      )}
    </div>
  );
}
