import Link from "next/link";
import { DocStatus } from "@/components/DocStatus";
import { formatDate, getContext, todayISO } from "@/lib/company";
import { AWAITING_CLOSE, DN_STATUSES, POD_OUTSTANDING } from "@/lib/warehouse/delivery";
import { createDelivery } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "Deliver" };

/** The views of the list. "Open" leaves out what is finished (Closed, Cancelled). */
const VIEWS: Record<string, { label: string; statuses: readonly string[] | null }> = {
  open: { label: "Open", statuses: DN_STATUSES.filter((s) => !["Closed", "Cancelled"].includes(s)) },
  pod: { label: "Proof of delivery outstanding", statuses: POD_OUTSTANDING },
  close: { label: "Signed for, awaiting close", statuses: AWAITING_CLOSE },
  closed: { label: "Closed", statuses: ["Closed"] },
  cancelled: { label: "Cancelled", statuses: ["Cancelled"] },
  all: { label: "All", statuses: null },
};

export default async function DeliverPage({ searchParams }: { searchParams: Promise<{ message?: string; show?: string; q?: string }> }) {
  const { message, show, q } = await searchParams;
  const view = VIEWS[show ?? ""] ? (show as string) : "open";
  const { supabase, can, hidden } = await getContext();
  let query = supabase
    .from("deliveries")
    .select("id, dn_number, reference, status, planned_date, driver, site_name, sites(name), delivery_items(id)")
    .order("planned_date", { ascending: false, nullsFirst: true })
    .limit(200);
  const statuses = VIEWS[view].statuses;
  if (statuses) query = query.in("status", statuses as string[]);
  const term = (q ?? "").replace(/[%_,()]/g, "").trim();
  if (term) query = query.or(`dn_number.ilike.%${term}%,reference.ilike.%${term}%,site_name.ilike.%${term}%`);
  const [{ data: deliveries }, { data: sites }] = await Promise.all([query, supabase.from("sites").select("id, name").order("name")]);
  const rows = (deliveries ?? []) as any[];
  const siteName = (s: any, typed?: string | null) => (Array.isArray(s) ? s[0]?.name : s?.name) ?? typed ?? "No site";
  const canEdit = can("deliveries", "create");
  const hideDriver = hidden("deliveries", "driver");

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Deliver</p>
          <h1>Deliveries</h1>
        </div>
      </div>
      {message && <p className="notice error">{message}</p>}

      <form className="row" action="/app/deliver">
        <input name="q" defaultValue={q ?? ""} placeholder="DN number, reference or site" aria-label="Search delivery notes" style={{ maxWidth: 320 }} />
        <select name="show" defaultValue={view} aria-label="Which delivery notes" style={{ maxWidth: 300 }}>
          {Object.entries(VIEWS).map(([key, v]) => <option key={key} value={key}>{v.label}</option>)}
        </select>
        <button className="btn ghost small" type="submit">Show</button>
      </form>

      {rows.length === 0 ? (
        <p className="card empty">{view === "open" && !term ? "No open delivery notes. Add one below, or create one from a signed picking slip." : "No delivery notes match."}</p>
      ) : (
        <div className="tablewrap">
          <table className="list">
            <thead>
              <tr><th>Date</th><th>Reference</th><th>Site</th><th>Driver</th><th>Items</th><th>Status</th></tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td>{formatDate(d.planned_date)}</td>
                  <td><Link href={`/app/deliver/${d.id}`}><strong>{d.dn_number || d.reference || "Delivery"}</strong></Link></td>
                  <td>{siteName(d.sites, d.site_name)}</td>
                  <td>{hideDriver ? "Hidden" : d.driver ?? "—"}</td>
                  <td className="num">{d.delivery_items?.length ?? 0}</td>
                  <td><DocStatus value={d.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canEdit && (
        <section id="new" className="card stack">
          <h2>New delivery</h2>
          <form className="form" action={createDelivery}>
            <div className="grid cols-2">
              <label className="field"><span>Reference</span><input name="reference" placeholder="Your own reference (optional). The DN number is automatic." /></label>
              <label className="field"><span>Site</span>
                <select name="site_id" defaultValue="">
                  <option value="">No site yet</option>
                  {(sites ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <label className="field"><span>Date</span><input name="planned_date" type="date" defaultValue={todayISO()} /></label>
              <label className="field"><span>Driver</span><input name="driver" /></label>
            </div>
            <p className="label">Items</p>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="row" style={{ flexWrap: "nowrap" }}>
                <input name={`item_${i}`} placeholder={i === 0 ? "e.g. 550W panels" : "Another item"} aria-label={`Item ${i + 1}`} />
                <input name={`qty_${i}`} type="number" min={0} step="any" defaultValue={1} style={{ width: 110 }} aria-label={`Quantity for item ${i + 1}`} />
              </div>
            ))}
            <label className="field"><span>Notes</span><textarea name="notes" rows={2} /></label>
            <div><SubmitButton className="btn primary">Add delivery</SubmitButton></div>
          </form>
        </section>
      )}
    </div>
  );
}
