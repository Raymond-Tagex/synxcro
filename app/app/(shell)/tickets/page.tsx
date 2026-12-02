import Link from "next/link";
import { notFound } from "next/navigation";
import { getContext } from "@/lib/company";
import { OPEN_TICKET_STATUSES, TICKET_CATEGORIES, TICKET_TONE, monitoringOverdue } from "@/lib/om/tickets";
import { reportQuery } from "@/lib/om/ticket-list";
import { PRIORITY_TONE } from "@/lib/om/visits";

export const metadata = { title: "Tickets" };

const SHOWS = { open: "Open", monitoring: "Monitoring", resolved: "Resolved", closed: "Closed or cancelled", all: "All" } as const;

export default async function TicketsPage({ searchParams }: { searchParams: Promise<{ q?: string; show?: string; category?: string; mine?: string; message?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("tickets", "view")) notFound();
  const show = (sp.show && sp.show in SHOWS ? sp.show : "open") as keyof typeof SHOWS;

  let q = ctx.supabase
    .from("tickets")
    .select("id, ticket_ref, subject, category, priority, status, assigned_name, assigned_to, reported_at, reported_by, monitoring_ends, jobs(jc_number, title, sites(name))")
    .eq("company_id", ctx.companyId);
  if (show === "open") q = q.in("status", OPEN_TICKET_STATUSES);
  if (show === "monitoring") q = q.eq("status", "Monitoring");
  if (show === "resolved") q = q.eq("status", "Resolved");
  if (show === "closed") q = q.in("status", ["Closed", "Cancelled"]);
  if (sp.category && (TICKET_CATEGORIES as readonly string[]).includes(sp.category)) q = q.eq("category", sp.category);
  if (sp.mine) q = q.eq("assigned_to", ctx.userId);
  const term = (sp.q ?? "").replace(/[%_,()]/g, "").trim();
  if (term) q = q.or(`ticket_ref.ilike.%${term}%,subject.ilike.%${term}%,reported_by.ilike.%${term}%`);

  const [{ data }, open, monitoring] = await Promise.all([
    q.order("created_at", { ascending: false }).limit(300),
    ctx.supabase.from("tickets").select("id", { count: "exact", head: true }).eq("company_id", ctx.companyId).in("status", OPEN_TICKET_STATUSES),
    ctx.supabase.from("tickets").select("id, status, monitoring_ends").eq("company_id", ctx.companyId).eq("status", "Monitoring"),
  ]);
  const rows = (data ?? []) as any[];
  const mon = (monitoring.data ?? []) as any[];
  const overdue = mon.filter(monitoringOverdue).length;
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const link = (o: Record<string, string>) => `/app/tickets?${new URLSearchParams({ show, ...(sp.category ? { category: sp.category } : {}), ...(sp.mine ? { mine: "1" } : {}), ...(sp.q ? { q: sp.q } : {}), ...o })}`;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Operations · O&amp;M</p>
          <h1>Service tickets</h1>
          <p className="muted">One reported fault each. Book visits from the ticket; it moves on as they are booked.</p>
        </div>
        <div className="row">
          <a className="btn ghost small" href={`/print/tickets?${reportQuery({ show, category: sp.category, mine: sp.mine, q: sp.q })}`}>Print list</a>
          <a className="btn ghost small" href={`/api/tickets/xlsx?${reportQuery({ show, category: sp.category, mine: sp.mine, q: sp.q })}`}>Excel</a>
          {ctx.can("tickets", "create") && <Link className="btn primary" href="/app/tickets/new">Log a ticket</Link>}
        </div>
      </div>
      {sp.message && <p className="notice">{sp.message}</p>}

      <div className="grid cols-3">
        <div className="card stat"><p className="label">Open</p><p className="value num">{open.count ?? 0}</p></div>
        <div className="card stat"><p className="label">Monitoring</p><p className="value num">{mon.length}</p></div>
        <div className="card stat"><p className="label">Monitoring ended, not closed</p><p className="value num" style={overdue ? { color: "var(--danger)" } : undefined}>{overdue}</p></div>
      </div>

      <div className="row" role="tablist" aria-label="Which tickets">
        {(Object.keys(SHOWS) as (keyof typeof SHOWS)[]).map((k) => (
          <Link key={k} className={`btn small ${show === k ? "dark" : "ghost"}`} href={link({ show: k })} aria-current={show === k ? "page" : undefined}>{SHOWS[k]}</Link>
        ))}
      </div>
      <form className="row" action="/app/tickets">
        <input type="hidden" name="show" value={show} />
        <input name="q" defaultValue={sp.q ?? ""} placeholder="TKT number, subject or who reported it" aria-label="Search tickets" style={{ maxWidth: 320 }} />
        <select name="category" defaultValue={sp.category ?? ""} aria-label="Category" style={{ maxWidth: 240 }}>
          <option value="">Every category</option>
          {TICKET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" name="mine" value="1" defaultChecked={!!sp.mine} style={{ width: 20, minHeight: 20 }} /> Mine</label>
        <button className="btn ghost small" type="submit">Show</button>
      </form>

      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>Ticket</th><th>Category</th><th>Job card / site</th><th>Assigned</th><th>Reported</th><th>Status</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={6} className="muted">No tickets here.</td></tr>}
            {rows.map((t) => {
              const job = one(t.jobs);
              const late = monitoringOverdue(t);
              return (
                <tr key={t.id}>
                  <td>
                    <Link href={`/app/tickets/${t.id}`}><strong>{t.ticket_ref}</strong></Link>
                    <div className="small">{t.subject}</div>
                    {t.priority !== "Normal" && <span className={`pill ${PRIORITY_TONE[t.priority] ?? ""}`}>{t.priority}</span>}
                  </td>
                  <td className="small">{t.category}</td>
                  <td className="small">{job ? `${job.jc_number ?? "No JC"} · ${one(job.sites)?.name ?? job.title}` : <span className="muted">No job card yet</span>}</td>
                  <td className="small">{t.assigned_name ?? <span className="muted">Nobody</span>}</td>
                  <td className="small">{new Date(t.reported_at).toLocaleDateString("en-ZA", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short" })}{t.reported_by ? ` · ${t.reported_by}` : ""}</td>
                  <td>
                    <span className={`pill ${TICKET_TONE[t.status] ?? ""}`}>{t.status}</span>
                    {t.status === "Monitoring" && t.monitoring_ends && (
                      <div className="small" style={late ? { color: "var(--danger)", fontWeight: 600 } : undefined}>{late ? `Monitoring ended ${t.monitoring_ends}` : `Until ${t.monitoring_ends}`}</div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
