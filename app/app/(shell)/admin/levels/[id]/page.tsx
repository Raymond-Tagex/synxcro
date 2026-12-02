import Link from "next/link";
import { notFound } from "next/navigation";
import { getContext } from "@/lib/company";
import { createAdminClient } from "@/lib/supabase/admin";
import { OPS } from "@/lib/tagex/permissions";
import { saveLevel, saveLevelJson } from "../../actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "Access level" };

const LABELS: Record<string, string> = {
  clients: "Clients & sites", site_visits: "Jobs (site visits)", delivery_notes: "Deliveries", delivery_lines: "Delivery items", signatures: "Sign-offs",
  stock_items: "Stock list", stock_requests: "Stock requests", stock_request_items: "Stock request lines (counts)",
  picking_slips: "Picking slips", picking_slip_items: "Picking slip lines (picked qty)",
  stock_returns: "Stock returns", stock_return_lines: "Stock return lines (received qty)",
  tagex_bom: "BOMs", tagex_bom_lines: "BOM lines", supplier_quotes: "Supplier quotes (edit = buyer: orders)", quote_lines: "Quote lines (prices)", suppliers: "Suppliers",
  stock_screen: "Stock screen (view = warehouse: receives BOM deliveries)",
  project_costing: "Project costing (budget, quote and cost per job card)",
  tickets: "Service tickets (deny Cost Recoverable to hide the money)",
  site_information: "Site information (system, equipment, documents per site)",
};
const FLAGS = [
  ["can_manage_users", "Admin: can manage people and access levels"],
  ["can_edit_permissions", "Can edit permissions"],
  ["can_delete_records", "Can delete records"],
  ["can_export_data", "Can export data"],
  ["can_view_restricted", "Can view restricted documents"],
  ["active", "Level is active"],
] as const;

export default async function LevelPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ message?: string }> }) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.canManageUsers) notFound();
  const admin = createAdminClient();
  const { data: l } = await admin.from("access_levels").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!l) notFound();
  const perms: Record<string, any> = l.permissions ?? {};
  const modules = Array.from(new Set([...Object.keys(LABELS), ...Object.keys(perms)])).filter((m) => typeof perms[m] === "object" || LABELS[m]);
  const box = { width: 20, minHeight: 20 };

  return (
    <div className="stack">
      <p className="small"><Link href="/app/admin/levels">← Access levels</Link></p>
      <div className="pagehead"><div><p className="label">Admin · Access level</p><h1>{l.name}</h1></div></div>
      {message && <p className="notice">{message}</p>}

      <form className="stack" action={saveLevel}>
        <input type="hidden" name="id" value={l.id} />
        <section className="card form">
          <div className="grid cols-2">
            <label className="field"><span>Name</span><input name="name" defaultValue={l.name} /></label>
            <label className="field"><span>Approval limit (R)</span><input name="approval_limit" type="number" min={0} defaultValue={l.approval_limit ?? 0} /></label>
          </div>
          <label className="field"><span>Description</span><input name="description" defaultValue={l.description ?? ""} /></label>
          {FLAGS.map(([k, label]) => (
            <label key={k} className="row" style={{ gap: 8 }}><input type="checkbox" name={k} defaultChecked={(l as any)[k] === true} style={box} /> {label}</label>
          ))}
        </section>

        <section className="card stack">
          <h2>What this level can do</h2>
          <p className="small muted">Ticks are combined across all of a person&apos;s levels. Unticking every box removes the area. Hidden fields: comma-separated field names they can&apos;t see.</p>
          <div className="tablewrap">
            <table className="list">
              <thead><tr><th>Area</th>{OPS.map((op) => <th key={op} style={{ textTransform: "capitalize" }}>{op}</th>)}<th>Hidden fields</th></tr></thead>
              <tbody>
                {modules.map((m) => {
                  const rule = perms[m] ?? {};
                  return (
                    <tr key={m}>
                      <td><input type="hidden" name="module" value={m} /><strong>{LABELS[m] ?? m}</strong>{LABELS[m] ? null : <div className="small muted">Tagex app area</div>}</td>
                      {OPS.map((op) => <td key={op}><input type="checkbox" name={`${m}:${op}`} defaultChecked={rule[op] === true} aria-label={`${m} ${op}`} style={box} /></td>)}
                      <td><input name={`${m}:deny_read`} defaultValue={(rule.fields?.deny_read ?? []).join(", ")} style={{ minWidth: 160 }} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <label className="field" style={{ maxWidth: 320 }}><span>Add another area by key (optional)</span><input name="add_module" placeholder="e.g. quotes" /></label>
        </section>
        <div><SubmitButton className="btn primary">Save level</SubmitButton></div>
      </form>

      <details className="card">
        <summary><strong>Advanced: edit the raw rules</strong></summary>
        <form className="form" action={saveLevelJson} style={{ marginTop: 12 }}>
          <input type="hidden" name="id" value={l.id} />
          <textarea name="json" rows={16} defaultValue={JSON.stringify(perms, null, 2)} style={{ fontFamily: "monospace", fontSize: 13 }} />
          <div><SubmitButton className="btn dark small">Save rules</SubmitButton></div>
        </form>
      </details>
    </div>
  );
}
