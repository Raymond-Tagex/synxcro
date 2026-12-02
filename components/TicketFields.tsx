import { TICKET_CATEGORIES, TICKET_CHANNELS } from "@/lib/om/tickets";
import { VISIT_PRIORITIES } from "@/lib/om/visits";

type Option = { id: string; label: string };

/** The fault's details, the same on "Log a ticket" and on the ticket's own page. */
export function TicketFields({ t = {}, jobs, equipment = [] }: { t?: Record<string, any>; jobs: Option[]; equipment?: Option[] }) {
  const full = { gridColumn: "1 / -1" };
  return (
    <div className="grid cols-2">
      <label className="field">
        <span>Category</span>
        <select name="category" defaultValue={t.category ?? ""} required>
          <option value="" disabled>Choose a category</option>
          {TICKET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Priority</span>
        <select name="priority" defaultValue={t.priority ?? "Normal"}>{VISIT_PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select>
      </label>
      <label className="field" style={full}><span>Subject</span><input name="subject" defaultValue={t.subject ?? ""} required minLength={3} placeholder="e.g. Inverter 2 offline since Monday" /></label>
      <label className="field" style={full}><span>What was reported</span><textarea name="description" rows={3} defaultValue={t.description ?? ""} /></label>
      <label className="field">
        <span>Job card (the installation)</span>
        <select name="job_id" defaultValue={t.job_id ?? ""}>
          <option value="">Not known yet</option>
          {jobs.map((j) => <option key={j.id} value={j.id}>{j.label}</option>)}
        </select>
      </label>
      {equipment.length > 0 && (
        <label className="field">
          <span>Equipment on record (from the site)</span>
          <select name="equipment_id" defaultValue={t.equipment_id ?? ""}>
            <option value="">Not on record / not known</option>
            {equipment.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
          </select>
        </label>
      )}
      <label className="field"><span>Equipment at fault</span><input name="asset" defaultValue={t.asset ?? ""} placeholder="e.g. Inverter 2, battery bank B" /></label>
      <label className="field"><span>Error code</span><input name="error_code" defaultValue={t.error_code ?? ""} /></label>
      <label className="field">
        <span>Reported via</span>
        <select name="channel" defaultValue={t.channel ?? ""}>
          <option value="">Choose how this was reported</option>
          {TICKET_CHANNELS.map((c) => <option key={c}>{c}</option>)}
        </select>
      </label>
      <label className="field"><span>Reported by</span><input name="reported_by" defaultValue={t.reported_by ?? ""} placeholder="Name" /></label>
      <label className="field"><span>Contact number</span><input name="contact_number" type="tel" defaultValue={t.contact_number ?? ""} /></label>
      <label className="field" style={full}><span>Channel detail (the number, address or alarm it came from)</span><input name="channel_detail" defaultValue={t.channel_detail ?? ""} /></label>
    </div>
  );
}
