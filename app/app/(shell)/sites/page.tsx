import Link from "next/link";
import { getContext } from "@/lib/company";
import { createClientRecord, createSite } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "Clients & sites" };

export default async function SitesPage({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  const { message } = await searchParams;
  const { supabase, can, hidden } = await getContext();
  const [{ data: clients }, { data: sites }] = await Promise.all([
    supabase.from("clients").select("id, name, contact_name, phone, email").order("name"),
    supabase.from("sites").select("id, name, address, clients(name)").order("name"),
  ]);
  const canEdit = can("clients", "create");
  const hideContact = hidden("clients", "contact_name");
  const hidePhone = hidden("clients", "phone");
  const hideEmail = hidden("clients", "email");
  const hideAddress = hidden("clients", "address");
  const clientName = (c: any) => (Array.isArray(c) ? c[0]?.name : c?.name) ?? "—";

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Shared by every module</p>
          <h1>Clients & sites</h1>
        </div>
      </div>
      {message && <p className="notice error">{message}</p>}
      <p className="muted small">Open a site for its system, equipment, documents, job cards and tickets.</p>
      <div className="grid cols-2">
        <section className="stack">
          <h2>Sites</h2>
          <div className="tablewrap">
            <table className="list">
              <thead><tr><th>Site</th><th>Client</th><th>Address</th></tr></thead>
              <tbody>
                {(sites ?? []).length === 0 && <tr><td colSpan={3} className="muted">No sites yet.</td></tr>}
                {(sites ?? []).map((s: any) => (
                  <tr key={s.id}><td><Link href={`/app/sites/${s.id}`}><strong>{s.name}</strong></Link></td><td>{clientName(s.clients)}</td><td>{hideAddress ? "Hidden" : s.address ?? "—"}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {canEdit && (
            <form className="card form" action={createSite}>
              <h3>Add a site</h3>
              <label className="field"><span>Site name</span><input name="name" required placeholder="e.g. Midrand warehouse rooftop" /></label>
              <label className="field"><span>Client</span>
                <select name="client_id" defaultValue="">
                  <option value="">No client</option>
                  {(clients ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label className="field"><span>Address</span><input name="address" /></label>
              <label className="field"><span>Notes (access, gate code)</span><textarea name="notes" rows={2} /></label>
              <div><SubmitButton className="btn primary">Add site</SubmitButton></div>
            </form>
          )}
        </section>
        <section className="stack">
          <h2>Clients</h2>
          <div className="tablewrap">
            <table className="list">
              <thead><tr><th>Client</th><th>Contact</th><th>Phone</th></tr></thead>
              <tbody>
                {(clients ?? []).length === 0 && <tr><td colSpan={3} className="muted">No clients yet.</td></tr>}
                {(clients ?? []).map((c: any) => (
                  <tr key={c.id}><td><strong>{c.name}</strong>{c.email && !hideEmail && <div className="small muted">{c.email}</div>}</td><td>{hideContact ? "Hidden" : c.contact_name ?? "—"}</td><td>{hidePhone ? "Hidden" : c.phone ?? "—"}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {canEdit && (
            <form className="card form" action={createClientRecord}>
              <h3>Add a client</h3>
              <label className="field"><span>Client name</span><input name="name" required /></label>
              <label className="field"><span>Contact person</span><input name="contact_name" /></label>
              <label className="field"><span>Phone</span><input name="phone" type="tel" /></label>
              <label className="field"><span>Email</span><input name="email" type="email" /></label>
              <div><SubmitButton className="btn primary">Add client</SubmitButton></div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
