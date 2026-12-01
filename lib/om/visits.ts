/**
 * Site visits (O&M phase 1), as the Tagex O&M scheduler runs them (C:\Projects\om-jc-logistics, mod-scheduler.js).
 * Shared by the calendar, the visit form, the actions and the printed job card.
 */

export const VISIT_STATUSES = ["Draft", "Scheduled", "Confirmed", "In Progress", "Completed", "Cancelled", "Rescheduled"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];
/** A technician on two of these at the same time is double-booked (Tagex ACTIVE_STATUSES). */
export const ACTIVE_STATUSES: VisitStatus[] = ["Scheduled", "Confirmed", "In Progress"];
export const VISIT_PRIORITIES = ["Low", "Normal", "High", "Urgent"] as const;
export const VISIT_TYPES = [
  "Reactive", "Preventative", "Project", "Maintenance", "Repair", "Inspection", "Testing", "Replacement",
  "Renovation", "Upgrade", "Cleaning", "Installation", "SSEG", "Residential", "De-Commissioning", "Other",
] as const;

/** The next steps from each status, as buttons on the visit page. Completing and cancelling ask for more. */
export const NEXT_STEPS: Partial<Record<VisitStatus, { to: VisitStatus; label: string }[]>> = {
  Draft: [{ to: "Scheduled", label: "Schedule" }],
  Scheduled: [{ to: "Confirmed", label: "Confirm with the client" }, { to: "In Progress", label: "Start" }],
  Confirmed: [{ to: "In Progress", label: "Start" }],
  "In Progress": [],
};

/** Status pill tones (the pill always carries the word). */
export const VISIT_TONE: Record<string, string> = {
  Draft: "pending", Scheduled: "planned", Confirmed: "dispatched", "In Progress": "in_progress",
  Completed: "done", Cancelled: "cancelled", Rescheduled: "partial",
};
export const PRIORITY_TONE: Record<string, string> = { Low: "pending", Normal: "planned", High: "partial", Urgent: "failed" };

// ── Time, in South Africa (UTC+2 all year: no daylight saving) ────────────
const SAST = 2 * 3600 * 1000;
/** "2026-12-03" + "09:30" in South African time, as an ISO instant. */
export function sastToIso(date: string, time: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const t = Date.parse(`${date}T${time}:00+02:00`);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
/** An instant as South African date and time parts. */
export function sastParts(iso: string) {
  const d = new Date(Date.parse(iso) + SAST);
  return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) };
}
export const sastTime = (iso: string) => sastParts(iso).time;
export const sastDate = (iso: string) => sastParts(iso).date;
/** The UTC instants that bound a South African day, for querying. */
export function sastDayBounds(date: string) {
  return { from: new Date(Date.parse(`${date}T00:00:00+02:00`)).toISOString(), to: new Date(Date.parse(`${date}T00:00:00+02:00`) + 86400000).toISOString() };
}

export function addDays(date: string, n: number) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function mondayOf(date: string) {
  const d = new Date(date + "T00:00:00Z");
  return addDays(date, -((d.getUTCDay() + 6) % 7));
}
export const isDate = (v?: string | null) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Two time ranges overlap when each starts before the other ends (touching end-to-start is not a clash). */
export const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) => Date.parse(aStart) < Date.parse(bEnd) && Date.parse(bStart) < Date.parse(aEnd);
