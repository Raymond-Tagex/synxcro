import Link from "next/link";
import { notFound } from "next/navigation";
import { JOB_TYPES, Status } from "@/components/Status";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { sastDate, sastTime } from "@/lib/om/visits";
import { createJob } from "../actions";

export const metadata = { title: "Job cards" };

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ q?: string; show?: string; message?: string }> }) {
  const { q, show, message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("jobs", "view")) notFound();
  let query = ctx.supabase
    .from("jobs")
    .select("id, jc_number, title, job_type, status, created_at, sites(name), site_visits(id, starts_at, status)")
    .eq("company_id", ctx.companyId);
  if (show !== "all") query = query.in("status", ["planned", "in_progress"]);
  const term = (q ?? "").replace(/[%_,()]/g, "").trim();
  if (term) query = query.or(`jc_number.ilike.%${term}%,title.ilike.%${term}%`);
  const [{ data }, { data: sites }] = await Promise.all([
    query.order("created_at", { ascending: false }).limit(300),
    ctx.supabase.from("sites").select("id, name").eq("company_id", ctx.companyId).order("name"),
  ]);
  const rows = (data ?? []) as any[];
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const now = Date.now();

  return (
    <div className="stack">
      <p className="small"><Link href="/app/schedule">← Schedule</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Schedule</p>
          <h1>Job cards</h1>
          <p className="muted">The job; its time on site is booked as visits on the Schedule.</p>
        </div>
      </div>
      {message && <p className="notice">{message}</p>}
      <form className="row" action="/app/schedule/jobs">
        <input name="q" defaultValue={q ?? ""} placeholder="JC number or title" aria-label="Search job cards" style={{ maxWidth: 300 }} />
        <select name="show" defaultValue={show ?? ""} aria-label="Which job cards" style={{ maxWidth: 220 }}>
          <option value="">Open (planned or in progress)</option>
          <option value="all">All</option>
        </select>
        <button className="btn ghost small" type="submit">Show</button>
      </form>
      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>Job card</th><th>Type</th><th>Site</th><th>Next visit</th><th className="num">Visits</th><th>Status</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={6} className="muted">No job cards.</td></tr>}
            {rows.map((j) => {
              const visits = ((j.site_visits ?? []) as any[]).filter((v) => !["Cancelled", "Rescheduled"].includes(v.status));
              const nextV = visits.filter((v) => Date.parse(v.starts_at) >= now - 86400000).sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
              return (
                <tr key={j.id}>
                  <td><Link href={`/app/schedule/jobs/${j.id}`}><strong>{j.jc_number ?? "No JC"}</strong></Link><div className="small muted">{j.title}</div></td>
                  <td>{JOB_TYPES[j.job_type]}</td>
                  <td>{one(j.sites)?.name ?? "—"}</td>
                  <td className="small">{nextV ? `${sastDate(nextV.starts_at)} ${sastTime(nextV.starts_at)} · ${nextV.status}` : "None booked"}</td>
                  <td className="num">{visits.length}</td>
                  <td><Status value={j.status} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {ctx.can("jobs", "create") && (
        <section className="card stack">
          <h2>New job card</h2>
          <form className="form grid cols-2" action={createJob}>
            <label className="field"><span>Title</span><input name="title" required placeholder="e.g. Quarterly inverter service" /></label>
            {ctx.canManageUsers && <label className="field"><span>Job card number (Admin, optional)</span><input name="jc_number" placeholder="Blank: the next number" /></label>}
            <label className="field">
              <span>Type</span>
              <select name="job_type" defaultValue="om">{Object.entries(JOB_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            </label>
            <label className="field">
              <span>Site</span>
              <select name="site_id" defaultValue="">
                <option value="">No site yet</option>
                {((sites ?? []) as any[]).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Scope / notes</span><textarea name="notes" rows={2} /></label>
            <div><SubmitButton className="btn primary">Add job card</SubmitButton></div>
          </form>
        </section>
      )}
    </div>
  );
}
