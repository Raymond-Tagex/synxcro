/**
 * O&M dashboard sums. Pure functions over plain rows (no database), so they can be tested on their own.
 * Dates are compared as SAST calendar days (YYYY-MM-DD strings); instants are ISO strings.
 */

export type TicketRow = { id: string; status: string; category: string; priority: string; created_at: string; resolved_at: string | null; closed_at: string | null; monitoring_ends: string | null; assigned_name: string | null };
export type VisitRow = { id: string; starts_at: string; status: string; technicians: string[] };
export type ProfileRow = { site_id: string; system_status: string | null; next_service_date: string | null; documents: Record<string, string> | null };
export type EquipmentRow = { id: string; site_id: string; status: string; warranty_expiry: string | null };

const OPEN = ["New", "Assigned", "In Progress", "Awaiting Spares", "Awaiting Client", "Visit Scheduled", "Second Visit Required", "Second Visit Scheduled"];
const DAY = 86400000;

/** The SAST calendar day of an instant. */
export const sastDay = (iso: string) => new Date(Date.parse(iso) + 2 * 3600000).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
export const mondayOf = (d: string) => addDays(d, -((new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7));
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY);

function countBy<T>(rows: T[], key: (r: T) => string | null | undefined) {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = key(r) || "—";
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export const AGE_BUCKETS = ["0–2 days", "3–7 days", "8–30 days", "Over 30 days"] as const;

export function ticketStats(rows: TicketRow[], today: string) {
  const open = rows.filter((t) => OPEN.includes(t.status));
  const monthStart = today.slice(0, 8) + "01";
  const age = (t: TicketRow) => daysBetween(sastDay(t.created_at), today);
  const aging = AGE_BUCKETS.map((label, i) => ({
    label,
    count: open.filter((t) => { const a = age(t); return i === 0 ? a <= 2 : i === 1 ? a >= 3 && a <= 7 : i === 2 ? a >= 8 && a <= 30 : a > 30; }).length,
  }));
  const resolvedThisMonth = rows.filter((t) => t.resolved_at && sastDay(t.resolved_at) >= monthStart);
  const resolveDays = resolvedThisMonth.map((t) => daysBetween(sastDay(t.created_at), sastDay(t.resolved_at!)));
  return {
    open: open.length,
    urgent: open.filter((t) => t.priority === "Urgent" || t.priority === "High").length,
    unassigned: open.filter((t) => !t.assigned_name).length,
    monitoring: rows.filter((t) => t.status === "Monitoring").length,
    monitoringOverdue: rows.filter((t) => t.status === "Monitoring" && !!t.monitoring_ends && t.monitoring_ends < today).length,
    openedThisMonth: rows.filter((t) => sastDay(t.created_at) >= monthStart).length,
    resolvedThisMonth: resolvedThisMonth.length,
    avgDaysToResolve: resolveDays.length ? Math.round((resolveDays.reduce((a, b) => a + b, 0) / resolveDays.length) * 10) / 10 : null,
    byStatus: countBy(open, (t) => t.status),
    byCategory: countBy(open, (t) => t.category),
    byTechnician: countBy(open, (t) => t.assigned_name ?? "Nobody"),
    aging,
  };
}

export function visitStats(rows: VisitRow[], today: string) {
  const live = rows.filter((v) => !["Cancelled", "Rescheduled"].includes(v.status));
  const monday = mondayOf(today);
  const sunday = addDays(monday, 6);
  const monthStart = today.slice(0, 8) + "01";
  const inWeek = live.filter((v) => { const d = sastDay(v.starts_at); return d >= monday && d <= sunday; });
  const perTech = new Map<string, number>();
  for (const v of inWeek) for (const t of v.technicians.length ? v.technicians : ["No technician"]) perTech.set(t, (perTech.get(t) ?? 0) + 1);
  const twoWeeks = addDays(today, 14);
  return {
    today: live.filter((v) => sastDay(v.starts_at) === today).length,
    thisWeek: inWeek.length,
    completedThisMonth: live.filter((v) => v.status === "Completed" && sastDay(v.starts_at) >= monthStart).length,
    noTechnicianSoon: live.filter((v) => { const d = sastDay(v.starts_at); return d >= today && d <= twoWeeks && v.technicians.length === 0 && v.status !== "Completed"; }).length,
    overdueOpen: live.filter((v) => sastDay(v.starts_at) < today && ["Scheduled", "Confirmed", "In Progress"].includes(v.status)).length,
    perTechnicianThisWeek: [...perTech.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}

export function siteStats(profiles: ProfileRow[], equipment: EquipmentRow[], today: string) {
  const in30 = addDays(today, 30);
  const in90 = addDays(today, 90);
  const inService = equipment.filter((e) => !["Removed", "Replaced"].includes(e.status));
  return {
    byStatus: countBy(profiles.filter((p) => p.system_status), (p) => p.system_status),
    offline: profiles.filter((p) => p.system_status === "Offline" || p.system_status === "Partially Operational").length,
    serviceOverdue: profiles.filter((p) => p.next_service_date && p.next_service_date < today).map((p) => p.site_id),
    serviceDue30: profiles.filter((p) => p.next_service_date && p.next_service_date >= today && p.next_service_date <= in30).map((p) => p.site_id),
    warrantyExpired: inService.filter((e) => e.warranty_expiry && e.warranty_expiry < today).length,
    warrantyEnding90: inService.filter((e) => e.warranty_expiry && e.warranty_expiry >= today && e.warranty_expiry <= in90),
    faultyEquipment: inService.filter((e) => ["Faulty", "RMA", "Under Warranty Claim"].includes(e.status)).length,
    missingDocuments: profiles.reduce((n, p) => n + Object.values(p.documents ?? {}).filter((s) => s === "Missing").length, 0),
    sitesWithMissing: profiles.filter((p) => Object.values(p.documents ?? {}).includes("Missing")).length,
  };
}
