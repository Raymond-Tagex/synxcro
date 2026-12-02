/** Service tickets: the vocabulary of the Tagex O&M platform (om-jc-logistics, mod-scheduler.js). */

export const TICKET_STATUSES = [
  "New", "Assigned", "In Progress", "Awaiting Spares", "Awaiting Client", "Visit Scheduled",
  "Second Visit Required", "Second Visit Scheduled", "Resolved", "Monitoring", "Closed", "Cancelled",
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** Still to be worked. Monitoring is neither open (not counted) nor finished (its visits are left alone). */
export const OPEN_TICKET_STATUSES: TicketStatus[] = [
  "New", "Assigned", "In Progress", "Awaiting Spares", "Awaiting Client", "Visit Scheduled", "Second Visit Required", "Second Visit Scheduled",
];
export const DONE_TICKET_STATUSES: TicketStatus[] = ["Closed", "Cancelled"];

export const TICKET_CATEGORIES = [
  "Inverter Fault", "Battery Fault", "Grid / Eskom Fault", "Solar Production Issue", "Communication Failure",
  "Monitoring Offline", "Preventative Maintenance", "Emergency Callout", "Warranty Claim", "General Support",
] as const;

export const TICKET_CHANNELS = ["WhatsApp", "Email", "Phone Call", "Site Walk-in", "Portal / Monitoring Alarm", "Internal"] as const;

/** Pill tone per status (the word is always shown too). */
export const TICKET_TONE: Record<string, string> = {
  New: "pending", Assigned: "planned", "In Progress": "in_progress", "Awaiting Spares": "partial", "Awaiting Client": "partial",
  "Visit Scheduled": "in_progress", "Second Visit Required": "partial", "Second Visit Scheduled": "in_progress",
  Resolved: "done", Monitoring: "dispatched", Closed: "done", Cancelled: "cancelled",
};

/** Today in South Africa, as YYYY-MM-DD. */
export const saToday = () => new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 10);

/** Monitoring is overdue once its end date (whole day, SA time) has passed. */
export const monitoringOverdue = (t: { status: string; monitoring_ends?: string | null }) =>
  t.status === "Monitoring" && !!t.monitoring_ends && t.monitoring_ends < saToday();

/** What a ticket becomes when a visit is booked for it: the first visit, or a second one. */
export function statusAfterVisitBooked(status: string): TicketStatus | null {
  if (status === "Second Visit Required") return "Second Visit Scheduled";
  if (["New", "Assigned", "In Progress", "Awaiting Spares", "Awaiting Client"].includes(status)) return "Visit Scheduled";
  return null;
}
