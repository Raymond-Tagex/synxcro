import Link from "next/link";
import { notFound } from "next/navigation";
import { SubmitButton } from "@/components/SubmitButton";
import { TicketFields } from "@/components/TicketFields";
import { getContext } from "@/lib/company";
import { companyPeople } from "@/lib/om/people";
import { warrantyState } from "@/lib/om/site-info";
import { TICKET_STATUSES, TICKET_TONE, monitoringOverdue, saToday } from "@/lib/om/tickets";
import { PRIORITY_TONE, VISIT_TONE, sastDate, sastTime } from "@/lib/om/visits";
import { Spares } from "./Spares";
import { addTicketNote, assignTicket, saveTicketCost, saveTicketDetails, setTicketStatus } from "../actions";

export const metadata = { title: "Ticket" };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" }) : "—");

export default async function TicketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ message?: string }> }) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("tickets", "view")) notFound();
  const { data } = await ctx.supabase
    .from("tickets")
    .select("*, jobs(id, jc_number, title, sites(id, name, address)), site_equipment(id, equipment_type, manufacturer, model, serial_number, status, warranty_expiry)")
    .eq("id", id)
    .eq("company_id", ctx.companyId)
    .maybeSingle();
  if (!data) notFound();
  const t = data as any;
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const job = one(t.jobs);
  const site = one(job?.sites);
  const canEdit = ctx.can("tickets", "edit");
  const showCost = !ctx.hidden("tickets", "cost_recoverable");
  const live = !["Closed", "Cancelled"].includes(t.status);

  const [{ data: visitRows }, { data: events }, { data: cost }, people, { data: jobRows }] = await Promise.all([
    ctx.supabase.from("site_visits").select("id, starts_at, ends_at, status, visit_type, work_done, visit_technicians(name)").eq("ticket_id", id).eq("company_id", ctx.companyId).order("starts_at"),
    ctx.supabase.from("ticket_events").select("*").eq("ticket_id", id).eq("company_id", ctx.companyId).order("created_at", { ascending: false }),
    // Row-level security returns nothing to someone not allowed to see the money.
    showCost ? ctx.supabase.from("ticket_costs").select("*").eq("ticket_id", id).maybeSingle() : Promise.resolve({ data: null }),
    canEdit && live ? companyPeople(ctx) : Promise.resolve([]),
    canEdit && live ? ctx.supabase.from("jobs").select("id, jc_number, title, sites(name)").eq("company_id", ctx.companyId).neq("status", "cancelled").order("created_at", { ascending: false }).limit(500) : Promise.resolve({ data: [] }),
  ]);
  const visits = (visitRows ?? []) as any[];
  const eq = one(t.site_equipment);
  const w = eq ? warrantyState(eq.warranty_expiry) : null;
  const { data: eqRows } = site && canEdit && live && ctx.can("site_information", "view")
    ? await ctx.supabase.from("site_equipment").select("id, equipment_type, manufacturer, model, serial_number, status").eq("site_id", site.id).eq("company_id", ctx.companyId).not("status", "in", "(Removed,Replaced)").order("equipment_type")
    : { data: [] };
  const equipmentOptions = ((eqRows ?? []) as any[]).map((e) => ({ id: e.id, label: [e.equipment_type, e.manufacturer, e.model, e.serial_number && `S/N ${e.serial_number}`].filter(Boolean).join(" · ") }));
  const jobs = ((jobRows ?? []) as any[]).map((j) => ({ id: j.id, label: `${j.jc_number ?? "No JC"} · ${one(j.sites)?.name ?? j.title}` }));
  if (job && !jobs.some((j) => j.id === job.id)) jobs.unshift({ id: job.id, label: `${job.jc_number ?? "No JC"} · ${site?.name ?? job.title}` });
  const late = monitoringOverdue(t);
  const bookHref = `/app/schedule/visit/new?ticket=${t.id}${job ? `&job=${job.id}` : ""}`;

  return (
    <div className="stack">
      <p className="small"><Link href="/app/tickets">← Tickets</Link>{job && <> · <Link href={`/app/schedule/jobs/${job.id}`}>Job card {job.jc_number}</Link></>}</p>
      <div className="pagehead">
        <div>
          <p className="label">Service ticket · {t.category}</p>
          <h1>
            {t.ticket_ref} · {t.subject} <span className={`pill ${TICKET_TONE[t.status] ?? ""}`}>{t.status}</span>{" "}
            <span className={`pill ${PRIORITY_TONE[t.priority] ?? ""}`}>{t.priority}</span>
          </h1>
          <p className="muted">{job ? <>{job.jc_number ?? "No JC"} · {site ? <Link href={`/app/sites/${site.id}`}>{[site.name, site.address].filter(Boolean).join(", ")}</Link> : job.title}</> : "No job card yet"}</p>
        </div>
        <div className="row">
          {live && ctx.can("jobs", "create") && <Link className="btn primary small" href={bookHref}>Book a visit</Link>}
          <a className="btn ghost small" href={`/print/ticket/${t.id}`}>Print ticket</a>
          <a className="btn ghost small" href={`/print/ticket/${t.id}?report=1`}>Full report</a>
        </div>
      </div>
      {message && <p className="notice">{message}</p>}
      {t.status === "Monitoring" && (
        <p className={`notice${late ? " error" : ""}`}>
          <strong>{late ? "Monitoring has ended:" : "Under monitoring:"}</strong> by {t.monitored_by} until {t.monitoring_ends}.{late ? " Close the ticket or reopen it." : ""}
        </p>
      )}

      <section className="card stack" style={{ gap: 6 }}>
        <div className="grid cols-3 small">
          <div><span className="label">Reported</span><div>{when(t.reported_at)}{t.reported_by ? ` · ${t.reported_by}` : ""}{t.contact_number ? ` · ${t.contact_number}` : ""}</div></div>
          <div><span className="label">Via</span><div>{t.channel ?? "—"}{t.channel_detail ? ` · ${t.channel_detail}` : ""}</div></div>
          <div><span className="label">Assigned to</span><div>{t.assigned_name ?? "Nobody"}</div></div>
          <div><span className="label">Equipment / error code</span><div>{t.asset ?? "—"}{t.error_code ? ` · ${t.error_code}` : ""}</div></div>
          <div><span className="label">Logged by</span><div>{t.created_by_name ?? "—"} · {when(t.created_at)}</div></div>
          <div><span className="label">Resolved / closed</span><div>{when(t.resolved_at)} / {when(t.closed_at)}</div></div>
        </div>
        {eq && (
          <p className="small" style={{ margin: 0 }}>
            <strong>Equipment:</strong> {[eq.equipment_type, eq.manufacturer, eq.model].filter(Boolean).join(" ")}{eq.serial_number ? `, S/N ${eq.serial_number}` : ""} · {eq.status}
            {eq.warranty_expiry ? ` · warranty ${w === "expired" ? "expired" : "until"} ${eq.warranty_expiry}` : " · no warranty date"}
            {w === "ok" || w === "soon" ? " (a warranty claim may apply)" : ""}
          </p>
        )}
        {t.description && <p style={{ whiteSpace: "pre-line", margin: 0 }}><strong>Reported:</strong> {t.description}</p>}
        {t.resolution && <p style={{ whiteSpace: "pre-line", margin: 0 }}><strong>Resolution:</strong> {t.resolution}</p>}
        {t.cancel_reason && <p className="small" style={{ margin: 0 }}><strong>Cancelled:</strong> {t.cancel_reason}</p>}
      </section>

      <section className="stack">
        <h2>Visits</h2>
        <div className="tablewrap">
          <table className="list">
            <thead><tr><th>When</th><th>Type</th><th>Technicians</th><th>Found and done</th><th>Status</th></tr></thead>
            <tbody>
              {visits.length === 0 && <tr><td colSpan={5} className="muted">No visits booked for this ticket.</td></tr>}
              {visits.map((v) => (
                <tr key={v.id}>
                  <td><Link href={`/app/schedule/visit/${v.id}`}><strong>{sastDate(v.starts_at)}</strong></Link><div className="small muted">{sastTime(v.starts_at)}–{sastTime(v.ends_at)}</div></td>
                  <td className="small">{v.visit_type}</td>
                  <td className="small">{(v.visit_technicians ?? []).map((x: any) => x.name).join(", ") || "—"}</td>
                  <td className="small" style={{ whiteSpace: "pre-line" }}>{v.work_done ?? "—"}</td>
                  <td><span className={`pill ${VISIT_TONE[v.status] ?? ""}`}>{v.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <Spares ctx={ctx} ticketId={t.id} live={live} visits={visits} />

      {canEdit && t.status !== "Cancelled" && (
        <form action={setTicketStatus} className="card form">
          <input type="hidden" name="id" value={t.id} />
          <h2>Move the ticket</h2>
          <div className="grid cols-2">
            <label className="field">
              <span>New status</span>
              <select name="to" defaultValue="" required>
                <option value="" disabled>Choose</option>
                {TICKET_STATUSES.filter((s) => s !== t.status).map((s) => <option key={s}>{s}</option>)}
              </select>
            </label>
            <label className="field"><span>Note (optional)</span><input name="note" /></label>
          </div>
          <label className="field"><span>Resolution (needed for Resolved, Monitoring and Closed)</span><textarea name="resolution" rows={2} defaultValue={t.resolution ?? ""} /></label>
          <div className="grid cols-2">
            <label className="field"><span>Monitored by (for Monitoring)</span><input name="monitored_by" defaultValue={t.monitored_by ?? ""} /></label>
            <label className="field"><span>Monitoring ends (for Monitoring)</span><input name="monitoring_ends" type="date" min={saToday()} defaultValue={t.monitoring_ends ?? ""} /></label>
          </div>
          <label className="field"><span>Why it is cancelled (for Cancelled)</span><input name="cancel_reason" /></label>
          <div><SubmitButton className="btn dark" pendingText="Saving…">Save status</SubmitButton></div>
        </form>
      )}

      {canEdit && live && (
        <form action={assignTicket} className="card row">
          <input type="hidden" name="id" value={t.id} />
          <label className="field" style={{ flex: 1, minWidth: 220 }}>
            <span>Assigned to</span>
            <select name="assigned_to" defaultValue={t.assigned_to ?? ""}>
              <option value="">Nobody</option>
              {(people as any[]).map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
            </select>
          </label>
          <SubmitButton className="btn ghost" pendingText="Saving…">Assign</SubmitButton>
        </form>
      )}

      {showCost && (
        <form action={saveTicketCost} className="card form">
          <input type="hidden" name="id" value={t.id} />
          <h2>Cost</h2>
          <div className="grid cols-2">
            <label className="row" style={{ gap: 8 }}><input type="checkbox" name="cost_recoverable" defaultChecked={!!cost?.cost_recoverable} disabled={!canEdit} style={{ width: 20, minHeight: 20 }} /> Cost recoverable (the client pays)</label>
            <label className="field"><span>What the ticket cost (R, ex VAT)</span><input name="cost" inputMode="decimal" defaultValue={cost?.cost != null ? Number(cost.cost).toFixed(2) : ""} disabled={!canEdit} /></label>
          </div>
          {cost?.updated_by && <p className="small muted" style={{ margin: 0 }}>Last set by {cost.updated_by} · {when(cost.updated_at)}</p>}
          {canEdit && <div><SubmitButton className="btn ghost" pendingText="Saving…">Save cost</SubmitButton></div>}
        </form>
      )}

      {canEdit && live && (
        <details className="card">
          <summary><strong>Change the details</strong> (category, subject, job card, who reported it)</summary>
          <form action={saveTicketDetails} className="stack" style={{ marginTop: 12 }}>
            <input type="hidden" name="id" value={t.id} />
            <TicketFields t={t} jobs={jobs} equipment={equipmentOptions} />
            <div><SubmitButton className="btn ghost" pendingText="Saving…">Save details</SubmitButton></div>
          </form>
        </details>
      )}

      <section className="stack">
        <h2>History</h2>
        {(ctx.can("tickets", "edit") || ctx.can("tickets", "create")) && (
          <form action={addTicketNote} className="row">
            <input type="hidden" name="id" value={t.id} />
            <input name="text" required minLength={2} placeholder="Add a note" aria-label="Note" style={{ flex: 1, minWidth: 220 }} />
            <SubmitButton className="btn ghost small" pendingText="Adding…">Add note</SubmitButton>
          </form>
        )}
        <div className="card stack" style={{ gap: 10 }}>
          {((events ?? []) as any[]).map((e) => (
            <div key={e.id} className="small">
              <span className="label">{e.kind}</span> <span className="muted">{when(e.created_at)} · {e.by_name ?? "—"}</span>
              <div style={{ whiteSpace: "pre-line" }}>{e.text}</div>
            </div>
          ))}
          {(events ?? []).length === 0 && <p className="muted small" style={{ margin: 0 }}>Nothing yet.</p>}
        </div>
      </section>
    </div>
  );
}
