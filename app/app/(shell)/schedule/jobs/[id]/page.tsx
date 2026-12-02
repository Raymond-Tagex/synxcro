import Link from "next/link";
import { notFound } from "next/navigation";
import { JOB_TYPES, Status } from "@/components/Status";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { TICKET_TONE } from "@/lib/om/tickets";
import { PRIORITY_TONE, VISIT_TONE, sastDate, sastTime } from "@/lib/om/visits";
import { setJobStatus } from "../../actions";

export const metadata = { title: "Job card" };

const NEXT: Record<string, { status: string; label: string }[]> = {
  planned: [{ status: "in_progress", label: "Mark in progress" }, { status: "cancelled", label: "Cancel job card" }],
  in_progress: [{ status: "done", label: "Mark done" }],
  done: [{ status: "in_progress", label: "Reopen" }],
  cancelled: [{ status: "planned", label: "Reopen" }],
};

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ message?: string }> }) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("jobs", "view")) notFound();
  const { data } = await ctx.supabase
    .from("jobs")
    .select("*, sites(id, name, address, clients(name)), site_visits(id, starts_at, ends_at, status, priority, visit_type, work_done, visit_technicians(name))")
    .eq("id", id)
    .eq("company_id", ctx.companyId)
    .maybeSingle();
  if (!data) notFound();
  const j = data as any;
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const site = one(j.sites);
  const visits = ((j.site_visits ?? []) as any[]).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const canTickets = ctx.can("tickets", "view");
  const { data: ticketRows } = canTickets
    ? await ctx.supabase.from("tickets").select("id, ticket_ref, subject, category, status").eq("job_id", j.id).eq("company_id", ctx.companyId).order("created_at", { ascending: false })
    : { data: [] };
  const tickets = (ticketRows ?? []) as any[];

  return (
    <div className="stack">
      <p className="small"><Link href="/app/schedule/jobs">← Job cards</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Job card · {JOB_TYPES[j.job_type]}</p>
          <h1>{j.jc_number ?? "No JC"} · {j.title} <Status value={j.status} /></h1>
          <p className="muted">{site ? <><Link href={`/app/sites/${site.id}`}>{site.name}</Link>{[site.address, one(site.clients)?.name].filter(Boolean).map((x: string) => ` · ${x}`).join("")}</> : "No site"}</p>
        </div>
        <div className="row">
          {ctx.can("jobs", "create") && <Link className="btn primary small" href={`/app/schedule/visit/new?job=${j.id}`}>Book a visit</Link>}
          <a className="btn ghost small" href={`/print/jobcard/${j.id}`}>Print job card</a>
          {ctx.can("costing", "view") && <Link className="btn ghost small" href={`/app/costing/${j.id}`}>Costing</Link>}
        </div>
      </div>
      {message && <p className="notice">{message}</p>}
      {j.notes && <p className="notice" style={{ whiteSpace: "pre-line" }}>{j.notes}</p>}

      <section className="stack">
        <h2>Visits</h2>
        <div className="tablewrap">
          <table className="list">
            <thead><tr><th>When</th><th>Type</th><th>Technicians</th><th>Found and done</th><th>Status</th></tr></thead>
            <tbody>
              {visits.length === 0 && <tr><td colSpan={5} className="muted">No visits booked yet.</td></tr>}
              {visits.map((v) => (
                <tr key={v.id}>
                  <td><Link href={`/app/schedule/visit/${v.id}`}><strong>{sastDate(v.starts_at)}</strong></Link><div className="small muted">{sastTime(v.starts_at)}–{sastTime(v.ends_at)}</div></td>
                  <td>{v.visit_type}<div><span className={`pill ${PRIORITY_TONE[v.priority] ?? ""}`}>{v.priority}</span></div></td>
                  <td className="small">{(v.visit_technicians ?? []).map((t: any) => t.name).join(", ") || "—"}</td>
                  <td className="small" style={{ whiteSpace: "pre-line" }}>{v.work_done ?? "—"}</td>
                  <td><span className={`pill ${VISIT_TONE[v.status] ?? ""}`}>{v.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {canTickets && (
        <section className="stack">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2>Service tickets</h2>
            {ctx.can("tickets", "create") && <Link className="btn ghost small" href={`/app/tickets/new?job=${j.id}`}>Log a ticket</Link>}
          </div>
          {tickets.length === 0 ? (
            <p className="muted small">No tickets on this job card.</p>
          ) : (
            <div className="tablewrap">
              <table className="list">
                <thead><tr><th>Ticket</th><th>Category</th><th>Status</th></tr></thead>
                <tbody>
                  {tickets.map((t) => (
                    <tr key={t.id}>
                      <td><Link href={`/app/tickets/${t.id}`}><strong>{t.ticket_ref}</strong></Link><div className="small muted">{t.subject}</div></td>
                      <td className="small">{t.category}</td>
                      <td><span className={`pill ${TICKET_TONE[t.status] ?? ""}`}>{t.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {ctx.can("jobs", "edit") && (NEXT[j.status] ?? []).length > 0 && (
        <div className="row">
          {(NEXT[j.status] ?? []).map((s) => (
            <form key={s.status} action={setJobStatus}>
              <input type="hidden" name="id" value={j.id} />
              <input type="hidden" name="status" value={s.status} />
              <SubmitButton className="btn ghost small" pendingText="Saving…">{s.label}</SubmitButton>
            </form>
          ))}
        </div>
      )}
    </div>
  );
}
