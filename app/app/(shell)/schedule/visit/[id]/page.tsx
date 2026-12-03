import Link from "next/link";
import { notFound } from "next/navigation";
import { SubmitButton } from "@/components/SubmitButton";
import { VisitForm } from "@/components/VisitForm";
import { getContext } from "@/lib/company";
import { companyPeople } from "@/lib/om/people";
import { loadSpares, spareState } from "@/lib/om/spares";
import { NEXT_STEPS, PRIORITY_TONE, VISIT_TONE, sastDate, sastTime, type VisitStatus } from "@/lib/om/visits";
import { cancelVisit, completeVisit, rescheduleVisit, setVisitStatus } from "../../visit-actions";

export const metadata = { title: "Site visit" };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" }) : "—");

export default async function VisitPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ message?: string }> }) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("jobs", "view")) notFound();
  const { data } = await ctx.supabase
    .from("site_visits")
    .select("*, jobs(id, jc_number, title, job_type, sites(name, address)), tickets(id, ticket_ref, subject), visit_technicians(user_id, name, email)")
    .eq("id", id)
    .eq("company_id", ctx.companyId)
    .maybeSingle();
  if (!data) notFound();
  const v = data as any;
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const job = one(v.jobs);
  const site = one(job?.sites);
  const ticket = one(v.tickets);
  const techs = (v.visit_technicians ?? []) as any[];
  const canEdit = ctx.can("jobs", "edit");
  const live = !["Completed", "Cancelled", "Rescheduled"].includes(v.status);
  const steps = canEdit ? NEXT_STEPS[v.status as VisitStatus] ?? [] : [];
  const people = canEdit && live ? await companyPeople(ctx) : [];
  const start = { date: sastDate(v.starts_at), time: sastTime(v.starts_at) };
  const end = { date: sastDate(v.ends_at), time: sastTime(v.ends_at) };
  // The parts this trip takes (asked for on its ticket), with where each is in the warehouse.
  const spares = ticket && ctx.can("tickets", "view") ? (await loadSpares(ctx, ticket.id)).filter((x) => x.visit_id === v.id && !x.removed) : [];

  return (
    <div className="stack">
      <p className="small"><Link href={`/app/schedule?view=day&date=${start.date}`}>← Schedule</Link>{job && <> · <Link href={`/app/schedule/jobs/${job.id}`}>Job card {job.jc_number}</Link></>}{ticket && <> · <Link href={`/app/tickets/${ticket.id}`}>Ticket {ticket.ticket_ref}</Link></>}</p>
      <div className="pagehead">
        <div>
          <p className="label">Site visit · {v.visit_type}</p>
          <h1>
            {job?.jc_number ? `${job.jc_number} · ` : ""}{job?.title ?? "Job card"} <span className={`pill ${VISIT_TONE[v.status] ?? ""}`}>{v.status}</span>{" "}
            <span className={`pill ${PRIORITY_TONE[v.priority] ?? ""}`}>{v.priority}</span>
          </h1>
          <p className="muted">
            {new Date(start.date + "T00:00:00").toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · {start.time}–{end.date !== start.date ? `${end.date} ` : ""}{end.time}
            {site?.name ? ` · ${site.name}` : ""}{site?.address ? `, ${site.address}` : ""}
          </p>
        </div>
        {job && <a className="btn ghost small" href={`/print/jobcard/${job.id}`}>Print job card</a>}
      </div>
      {message && <p className="notice">{message}</p>}

      <section className="card stack" style={{ gap: 6 }}>
        <div className="grid cols-3 small">
          <div><span className="label">Technicians</span><div>{techs.length ? techs.map((t) => t.name).join(", ") : "None yet"}</div></div>
          <div><span className="label">Booked by</span><div>{v.created_by_name ?? "—"} · {when(v.created_at)}</div></div>
          <div><span className="label">Started / completed</span><div>{when(v.started_at)} / {v.completed_at ? `${when(v.completed_at)}${v.completed_by ? ` by ${v.completed_by}` : ""}` : "—"}</div></div>
        </div>
        {v.notes && <p style={{ whiteSpace: "pre-line", margin: 0 }}><strong>Notes:</strong> {v.notes}</p>}
        {v.conflict_reason && <p className="small" style={{ margin: 0 }}><strong>Booked although a technician was double-booked:</strong> {v.conflict_reason}</p>}
        {v.work_done && <p style={{ whiteSpace: "pre-line", margin: 0 }}><strong>Found and done:</strong> {v.work_done}</p>}
        {v.cancel_reason && <p className="small" style={{ margin: 0 }}><strong>{v.status === "Rescheduled" ? "Rescheduled" : "Cancelled"}:</strong> {v.cancel_reason}</p>}
      </section>

      {spares.length > 0 && (
        <section className="card stack" style={{ gap: 6 }}>
          <h3>Spares to take</h3>
          {spares.map((x) => {
            const st = spareState(x);
            return (
              <div key={x.id} className="row small" style={{ justifyContent: "space-between", gap: 8 }}>
                <span>{x.qty_requested}{x.unit ? ` ${x.unit}` : ""} × {x.code ? <strong>{x.code} </strong> : null}{x.description}</span>
                <span><span className={`pill ${st.tone}`}>{st.word}</span>{st.detail ? <span className="muted"> {st.detail}</span> : null}</span>
              </div>
            );
          })}
          <p className="small muted" style={{ margin: 0 }}>Record what was fitted on <Link href={`/app/tickets/${ticket.id}#spares`}>the ticket</Link>.</p>
        </section>
      )}

      {canEdit && live && (
        <section className="stack">
          {steps.length > 0 && (
            <div className="row">
              {steps.map((s) => (
                <form key={s.to} action={setVisitStatus}>
                  <input type="hidden" name="id" value={v.id} />
                  <input type="hidden" name="to" value={s.to} />
                  <SubmitButton className="btn dark small" pendingText="Saving…">{s.label}</SubmitButton>
                </form>
              ))}
            </div>
          )}
          {v.status !== "Draft" && (
            <form action={completeVisit} className="card form">
              <input type="hidden" name="id" value={v.id} />
              <h2>Complete the visit</h2>
              <label className="field"><span>What was found and done on site</span><textarea name="work_done" rows={3} required minLength={3} /></label>
              <div><SubmitButton pendingText="Completing…">Complete visit</SubmitButton></div>
            </form>
          )}
          <details className="card">
            <summary><strong>Change the visit</strong> (time, type, priority, technicians, notes)</summary>
            <div style={{ marginTop: 12 }}>
              <VisitForm
                defaults={{ visitId: v.id, date: start.date, start: start.time, end: end.time, endDate: end.date, visitType: v.visit_type, priority: v.priority, notes: v.notes ?? "", techs: techs.map((t) => t.user_id) }}
                jobs={[]}
                sites={[]}
                people={people}
                canTypeJcNumber={false}
              />
            </div>
          </details>
          {["Draft", "Scheduled", "Confirmed"].includes(v.status) && (
            <details className="card">
              <summary><strong>Reschedule</strong> (keeps this visit, marked Rescheduled, and books a new one)</summary>
              <form action={rescheduleVisit} className="stack" style={{ marginTop: 12 }}>
                <input type="hidden" name="id" value={v.id} />
                <div className="grid cols-3">
                  <label className="field"><span>New date</span><input type="date" name="date" required defaultValue={start.date} /></label>
                  <label className="field"><span>Start</span><input type="time" name="start" required defaultValue={start.time} /></label>
                  <label className="field"><span>End</span><input type="time" name="end" required defaultValue={end.time} /></label>
                </div>
                <label className="field"><span>Why it moves (optional)</span><input name="why" placeholder="e.g. client asked for Thursday" /></label>
                <label className="field"><span>If a technician is already booked then: why book it anyway? (leave blank to be told first)</span><input name="conflict_reason" /></label>
                <div><SubmitButton className="btn ghost" pendingText="Rescheduling…">Reschedule</SubmitButton></div>
              </form>
            </details>
          )}
          <details className="card">
            <summary>Cancel this visit</summary>
            <form action={cancelVisit} className="row" style={{ marginTop: 12 }}>
              <input type="hidden" name="id" value={v.id} />
              <input name="reason" required minLength={6} placeholder="Why it is cancelled" aria-label="Why the visit is cancelled" style={{ maxWidth: 360 }} />
              <SubmitButton className="btn ghost small" pendingText="Cancelling…">Cancel visit</SubmitButton>
            </form>
          </details>
        </section>
      )}
    </div>
  );
}
