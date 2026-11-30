import Link from "next/link";
import { notFound } from "next/navigation";
import { LineEditor } from "@/components/LineEditor";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { createRequest } from "../actions";

export const metadata = { title: "New stock request" };

export default async function NewRequestPage({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("requests", "create")) notFound();
  const [{ data: jobs }, { data: sites }] = await Promise.all([
    ctx.supabase.from("jobs").select("id, jc_number, title").eq("company_id", ctx.companyId).neq("status", "cancelled").order("created_at", { ascending: false }).limit(300),
    ctx.supabase.from("sites").select("id, name").eq("company_id", ctx.companyId).order("name"),
  ]);
  return (
    <div className="stack" style={{ maxWidth: 980 }}>
      <p className="small"><Link href="/app/requests">← Stock requests</Link></p>
      <div className="pagehead"><div><p className="label">Warehouse</p><h1>New stock request</h1><p className="muted">The SR number is issued when you save.</p></div></div>
      {message && <p className="notice error">{message}</p>}
      <form className="card form" action={createRequest}>
        <div className="grid cols-2">
          <label className="field"><span>Job card</span>
            <select name="job_id" defaultValue="">
              <option value="">None</option>
              {(jobs ?? []).map((j: any) => <option key={j.id} value={j.id}>{j.jc_number ? `${j.jc_number} · ` : ""}{j.title}</option>)}
            </select>
          </label>
          <label className="field"><span>Site</span>
            <select name="site_id" defaultValue="">
              <option value="">Not on the site list</option>
              {(sites ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="field"><span>Site name (if not on the list)</span><input name="request_site" /></label>
          <label className="field"><span>Requested by</span><input name="requested_by" defaultValue={ctx.fullName ?? ""} /></label>
          <label className="field"><span>Needed by</span><input name="required_by" type="date" /></label>
          <label className="field"><span>Priority</span><select name="priority" defaultValue="Normal"><option>Normal</option><option>Urgent</option></select></label>
        </div>
        <label className="field"><span>Notes</span><textarea name="notes" rows={2} /></label>
        <h2>Lines</h2>
        <LineEditor />
        <div><SubmitButton pendingText="Saving request…">Save stock request</SubmitButton></div>
      </form>
    </div>
  );
}
