"use client";

import { useActionState, useState } from "react";
import { saveVisit, type VisitFormState } from "@/app/app/(shell)/schedule/visit-actions";
import { VISIT_PRIORITIES, VISIT_TYPES } from "@/lib/om/visits";

type Option = { id: string; label: string };
type Person = { user_id: string; name: string; role: string };
export type VisitDefaults = {
  visitId?: string;
  jobId?: string;
  /** Booked for a service ticket: its id and how to name it. */
  ticketId?: string;
  ticketLabel?: string;
  date: string;
  start: string;
  end: string;
  endDate?: string;
  visitType?: string;
  priority?: string;
  notes?: string;
  techs?: string[];
};

/**
 * Book or change a site visit. Every field is held here, so a refusal (a double booking, a missing time) keeps what was
 * typed; the clashes are listed and a reason lets it be booked anyway.
 */
export function VisitForm({
  defaults,
  jobs,
  sites,
  people,
  canTypeJcNumber,
}: {
  defaults: VisitDefaults;
  jobs: Option[];
  sites: Option[];
  people: Person[];
  canTypeJcNumber: boolean;
}) {
  const [state, action, pending] = useActionState<VisitFormState, FormData>(saveVisit, {});
  const editing = !!defaults.visitId;
  const [jobId, setJobId] = useState(defaults.jobId ?? (jobs.length ? "" : "new"));
  const [jobTitle, setJobTitle] = useState("");
  const [jobType, setJobType] = useState("om");
  const [siteId, setSiteId] = useState("");
  const [jc, setJc] = useState("");
  const [date, setDate] = useState(defaults.date);
  const [endDate, setEndDate] = useState(defaults.endDate && defaults.endDate !== defaults.date ? defaults.endDate : "");
  const [start, setStart] = useState(defaults.start);
  const [end, setEnd] = useState(defaults.end);
  const [visitType, setVisitType] = useState(defaults.visitType ?? "Maintenance");
  const [priority, setPriority] = useState(defaults.priority ?? "Normal");
  const [notes, setNotes] = useState(defaults.notes ?? "");
  const [techs, setTechs] = useState<string[]>(defaults.techs ?? []);
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState(false);
  const toggle = (id: string) => setTechs((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));

  return (
    <form action={action} className="stack">
      {editing && <input type="hidden" name="visit_id" value={defaults.visitId} />}
      {!editing && defaults.ticketId && (
        <>
          <input type="hidden" name="ticket_id" value={defaults.ticketId} />
          <p className="notice" style={{ margin: 0 }}>For ticket <strong>{defaults.ticketLabel}</strong>. Booking moves the ticket to Visit Scheduled.</p>
        </>
      )}
      {state.error && (
        <div className="notice" role="alert">
          <strong>{state.error}</strong>
          {state.conflicts && state.conflicts.length > 0 && (
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{state.conflicts.map((c) => <li key={c} className="small">{c}</li>)}</ul>
          )}
        </div>
      )}

      {!editing && (
        <fieldset className="card form" style={{ border: "1px solid var(--line)" }}>
          <legend className="label">Job card</legend>
          <label className="field">
            <span>Job card</span>
            <select name="job_id" value={jobId} onChange={(e) => setJobId(e.target.value)} required>
              <option value="" disabled>Choose a job card</option>
              <option value="new">+ A new job card</option>
              {jobs.map((j) => <option key={j.id} value={j.id}>{j.label}</option>)}
            </select>
          </label>
          {jobId === "new" && (
            <div className="grid cols-3">
              <label className="field"><span>Title</span><input name="job_title" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} placeholder="e.g. Quarterly inverter service" required /></label>
              <label className="field">
                <span>Type</span>
                <select name="job_type" value={jobType} onChange={(e) => setJobType(e.target.value)}>
                  <option value="om">O&amp;M</option><option value="ci">C&amp;I</option><option value="residential">Residential</option><option value="general">General</option>
                </select>
              </label>
              <label className="field">
                <span>Site</span>
                <select name="site_id" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                  <option value="">No site yet</option>
                  {sites.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </label>
              {canTypeJcNumber && <label className="field"><span>Job card number (Admin, optional)</span><input name="jc_number" value={jc} onChange={(e) => setJc(e.target.value)} placeholder="Blank: the next number" /></label>}
            </div>
          )}
        </fieldset>
      )}

      <div className="grid cols-3">
        <label className="field"><span>Date</span><input type="date" name="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
        <label className="field"><span>Start</span><input type="time" name="start" value={start} onChange={(e) => setStart(e.target.value)} required /></label>
        <label className="field"><span>End</span><input type="time" name="end" value={end} onChange={(e) => setEnd(e.target.value)} required /></label>
        <label className="field"><span>Ends on another day? (optional)</span><input type="date" name="end_date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
        <label className="field">
          <span>Type of visit</span>
          <select name="visit_type" value={visitType} onChange={(e) => setVisitType(e.target.value)}>
            {VISIT_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Priority</span>
          <select name="priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
            {VISIT_PRIORITIES.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
      </div>

      <fieldset className="card" style={{ border: "1px solid var(--line)" }}>
        <legend className="label">Technicians</legend>
        {people.length === 0 ? (
          <p className="small muted">Nobody to choose yet: people are added on the Team or Admin page.</p>
        ) : (
          <div className="grid cols-3" style={{ gap: 6 }}>
            {people.map((p) => (
              <label key={p.user_id} className="row" style={{ gap: 8, flexWrap: "nowrap", minHeight: 44 }}>
                <input type="checkbox" name="tech" value={p.user_id} checked={techs.includes(p.user_id)} onChange={() => toggle(p.user_id)} style={{ width: 22, height: 22, flex: "none" }} />
                <span>{p.name}<span className="small muted"> · {p.role}</span></span>
              </label>
            ))}
          </div>
        )}
      </fieldset>

      <label className="field"><span>Notes for the technicians</span><textarea name="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>

      {state.conflicts && state.conflicts.length > 0 && (
        <label className="field">
          <span>Book it anyway: why? (kept on the visit)</span>
          <input name="conflict_reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Sipho finishes the first site by 11:00" />
        </label>
      )}
      {!editing && (
        <label className="row small" style={{ gap: 8 }}>
          <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} style={{ width: 22, height: 22 }} />
          Save as a draft (not on the technicians' schedule yet)
          <input type="hidden" name="status" value={draft ? "Draft" : "Scheduled"} />
        </label>
      )}
      <div>
        <button className="btn primary" type="submit" disabled={pending} aria-busy={pending}>
          {pending ? "Saving…" : editing ? "Save visit" : "Book visit"}
        </button>
      </div>
    </form>
  );
}
