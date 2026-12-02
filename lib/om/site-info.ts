/** Site information: the vocabulary of the Tagex O&M platform (mod-siteinfo.js). No FICA or financial fields. */

export const EQUIPMENT_TYPES = ["PV Module", "Inverter", "Battery", "Monitoring", "DB", "Meter", "Mounting", "Cabling", "Other"] as const;
export const EQUIPMENT_STATUSES = ["Active", "Faulty", "Removed", "Replaced", "RMA", "Under Warranty Claim", "Unknown"] as const;
export const DOC_KEYS = [
  "Installation Documents", "Electrical CoC", "System Handover", "Warranty Documents", "Site Photos",
  "Previous Service Reports", "SLD", "Electrical Drawings", "Datasheets", "Commissioning Documents",
] as const;
export const DOC_STATUSES = ["Complete", "Missing", "Pending", "Not Applicable"] as const;
export const SYSTEM_STATUSES = [
  "Operational", "Operational - Monitoring Issue", "Partially Operational", "Offline", "Under Maintenance",
  "Awaiting Parts", "Awaiting Client", "Awaiting Insurance", "Decommissioned", "Unknown",
] as const;

export const SYSTEM_TONE: Record<string, string> = {
  Operational: "done", "Operational - Monitoring Issue": "partial", "Partially Operational": "partial", Offline: "failed",
  "Under Maintenance": "in_progress", "Awaiting Parts": "partial", "Awaiting Client": "partial", "Awaiting Insurance": "partial",
  Decommissioned: "cancelled", Unknown: "pending",
};
export const EQUIPMENT_TONE: Record<string, string> = {
  Active: "done", Faulty: "failed", Removed: "cancelled", Replaced: "cancelled", RMA: "partial", "Under Warranty Claim": "partial", Unknown: "pending",
};
export const DOC_TONE: Record<string, string> = { Complete: "done", Missing: "failed", Pending: "partial", "Not Applicable": "pending" };

type Kind = "text" | "date" | "int" | "num" | "textarea" | "select" | "email" | "tel";
export type ProfileField = { key: string; label: string; kind: Kind; options?: readonly string[] };

/** The profile, in the groups the page shows (Tagex tabs: Overview, Client & Site, System, O&M). */
export const PROFILE_GROUPS: { title: string; fields: ProfileField[] }[] = [
  {
    title: "Overview",
    fields: [
      { key: "system_status", label: "Current system status", kind: "select", options: SYSTEM_STATUSES },
      { key: "installation_category", label: "Installation category", kind: "select", options: ["Project - PPA", "Project - Direct Purchase", "Residential - SUBS", "Residential - Direct Purchase", "Commercial", "Other"] },
      { key: "site_type", label: "Site type", kind: "select", options: ["Residential", "Commercial", "Industrial", "Agricultural", "Other"] },
      { key: "sub_sol_number", label: "SUB / SOL number", kind: "text" },
      { key: "installation_date", label: "Installation date", kind: "date" },
      { key: "responsible_person", label: "Responsible person", kind: "text" },
      { key: "project_manager", label: "Project manager", kind: "text" },
      { key: "operations_manager", label: "Operations manager", kind: "text" },
      { key: "team_leader", label: "Team leader", kind: "text" },
    ],
  },
  {
    title: "Client & site",
    fields: [
      { key: "site_contact", label: "Site contact", kind: "text" },
      { key: "cell_number", label: "Cell number", kind: "tel" },
      { key: "alternative_number", label: "Alternative number", kind: "tel" },
      { key: "email", label: "Email address", kind: "email" },
      { key: "postal_address", label: "Postal address", kind: "text" },
      { key: "operational_requirements", label: "Operational requirements (access, PPE, times)", kind: "textarea" },
    ],
  },
  {
    title: "System",
    fields: [
      { key: "panel_make", label: "Panel manufacturer", kind: "text" },
      { key: "panel_model", label: "Panel model", kind: "text" },
      { key: "panel_qty", label: "Panel quantity", kind: "int" },
      { key: "panel_kwp", label: "Total panel capacity (kWp)", kind: "num" },
      { key: "inverter_make", label: "Inverter manufacturer", kind: "text" },
      { key: "inverter_model", label: "Inverter model", kind: "text" },
      { key: "inverter_qty", label: "Inverter quantity", kind: "int" },
      { key: "inverter_kw", label: "Total inverter capacity (kW)", kind: "num" },
      { key: "battery_make", label: "Battery manufacturer", kind: "text" },
      { key: "battery_model", label: "Battery model", kind: "text" },
      { key: "battery_qty", label: "Battery quantity", kind: "int" },
      { key: "battery_kwh", label: "Total battery capacity (kWh)", kind: "num" },
      { key: "monitoring_system", label: "Monitoring system", kind: "text" },
      { key: "monitoring_platform", label: "Monitoring platform", kind: "text" },
      { key: "monitoring_reference", label: "Monitoring reference", kind: "text" },
      { key: "technical_notes", label: "Technical notes", kind: "textarea" },
    ],
  },
  {
    title: "O&M",
    fields: [
      { key: "om_start_date", label: "O&M start date", kind: "date" },
      { key: "last_service_date", label: "Last service date", kind: "date" },
      { key: "next_service_date", label: "Next service date", kind: "date" },
      { key: "om_agreement", label: "O&M agreement", kind: "text" },
      { key: "om_contact", label: "O&M contact", kind: "text" },
      { key: "contract_type", label: "Contract type", kind: "select", options: ["PPA", "SUB", "Direct Purchase", "Rental", "Other"] },
      { key: "contract_signed_date", label: "Contract signed date", kind: "date" },
      { key: "contract_term", label: "Contract term", kind: "text" },
      { key: "buyout_info", label: "Buyout / transfer information", kind: "textarea" },
      { key: "om_notes", label: "O&M notes", kind: "textarea" },
    ],
  },
];
export const PROFILE_FIELDS = PROFILE_GROUPS.flatMap((g) => g.fields);

/** A form value as the column wants it; undefined when it can't be read (the action refuses). */
export function readField(f: ProfileField, raw: string): string | number | null | undefined {
  const v = raw.trim();
  if (!v) return null;
  switch (f.kind) {
    case "date": return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
    case "int": return /^\d+$/.test(v) ? Number(v) : undefined;
    case "num": { const n = Number(v.replace(",", ".")); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined; }
    case "select": return f.options!.includes(v) ? v : undefined;
    default: return v;
  }
}

/** Today in South Africa, YYYY-MM-DD. */
const saToday = () => new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

/** Warranty: expired, ending within 90 days, or fine. */
export function warrantyState(expiry: string | null | undefined): "expired" | "soon" | "ok" | null {
  if (!expiry) return null;
  const today = saToday();
  if (expiry < today) return "expired";
  if (expiry <= addDays(today, 90)) return "soon";
  return "ok";
}

/** A service date that has passed. */
export const serviceOverdue = (next: string | null | undefined) => !!next && next < saToday();
