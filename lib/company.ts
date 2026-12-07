import { redirect } from "next/navigation";
import { billingState, type BillingRow, type BillingState } from "@/lib/billing/plans";
import { createClient } from "@/lib/supabase/server";
import type { Op, Permissions } from "@/lib/tagex/permissions";

export type Role = "owner" | "office" | "field" | "viewer";

/** SYNxCRO areas and the Tagex Access Level module that governs each (same keys as the Tagex apps). */
export const MODULE_KEYS = {
  clients: "clients",
  sites: "clients",
  jobs: "site_visits",
  deliveries: "delivery_notes",
  delivery_items: "delivery_lines",
  signoffs: "signatures",
  stock: "stock_items",
  requests: "stock_requests",
  request_lines: "stock_request_items",
  slips: "picking_slips",
  slip_lines: "picking_slip_items",
  returns: "stock_returns",
  return_lines: "stock_return_lines",
  boms: "tagex_bom",
  bom_lines: "tagex_bom_lines",
  quotes: "supplier_quotes",
  quote_lines: "quote_lines",
  suppliers: "suppliers",
  stock_screen: "stock_screen",
  costing: "project_costing",
  tickets: "tickets",
  site_information: "site_information",
} as const;
export type Area = keyof typeof MODULE_KEYS;

/** SYNxCRO columns and the Tagex field names a role may be denied (deny_read / deny_write). */
const FIELD_NAMES: Record<string, Record<string, string[]>> = {
  clients: {
    contact_name: ["Contact Person", "Contact Name", "Primary Contact"],
    phone: ["Phone", "Contact Number", "Cell", "Mobile", "Telephone"],
    email: ["Email", "Contact Email", "Email Address"],
    address: ["Address", "Physical Address", "Site Address"],
  },
  delivery_notes: {
    driver: ["Vehicle / Driver", "Driver", "Driver Name"],
    notes: ["Notes"],
  },
  tickets: {
    cost_recoverable: ["Cost Recoverable"],
    cost: ["Ticket Cost", "Cost Recoverable"],
  },
  site_visits: {
    crew: ["Technician", "Technicians", "Assigned To", "Crew"],
    notes: ["Notes", "Description"],
  },
};

export type Context = {
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
  email: string;
  companyId: string;
  companyName: string;
  modules: string[];
  role: Role;
  roleLabel: string;
  fullName: string | null;
  source: "synxcro" | "tagex_iam" | "directory";
  canManageUsers: boolean;
  can: (area: Area, op: Op) => boolean;
  /** The owner, or an Admin who manages users: sees billing and pays. */
  billingAdmin: boolean;
  /** Where the company stands with billing; "read_only" turns every create/edit/delete off (as the database does). */
  billing: BillingState & { row: BillingRow | null };
  /** True when this role may not read the given SYNxCRO column of the area. */
  hidden: (area: Area, column: string) => boolean;
};

const REFRESH_MS = 10 * 60 * 1000;

function buildCan(role: Role, permissions: Permissions | null) {
  return (area: Area, op: Op) => {
    const module = MODULE_KEYS[area];
    if (permissions) return permissions[module]?.[op] === true;
    // Money: on plain roles only owners and office staff see or set costs (public.costing_can says the same).
    if (module === "project_costing") return role === "owner" || role === "office";
    if (op === "view") return true;
    if (op === "create" || op === "edit") return role !== "viewer";
    return role === "owner" || role === "office";
  };
}

function buildHidden(permissions: Permissions | null) {
  return (area: Area, column: string) => {
    if (!permissions) return false;
    const module = MODULE_KEYS[area];
    const denied = permissions[module]?.fields?.deny_read ?? [];
    const names = FIELD_NAMES[module]?.[column] ?? [];
    return names.some((n) => denied.includes(n));
  };
}

/** The signed-in user and their company. Sends them to login or onboarding if either is missing. */
export async function getContext(): Promise<Context> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const load = async () =>
    (
      await supabase
        .from("memberships")
        .select("*, companies(name, modules)")
        .eq("user_id", user.id)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle()
    ).data as any;

  let membership = await load();
  if (!membership) {
    // Someone may have invited this email address: join that company first.
    const { data: joined } = await supabase.rpc("accept_invites");
    if (typeof joined === "number" && joined > 0) membership = await load();
  }
  if (!membership) redirect("/app/onboarding");

  // Tagex staff: re-read their account and Access Levels from Tagex every 10 minutes, so a
  // disabled account or a changed role takes effect without waiting for them to sign out.
  if (membership.source === "tagex_iam") {
    const synced = membership.iam_synced_at ? new Date(membership.iam_synced_at).getTime() : 0;
    if (Date.now() - synced > REFRESH_MS) {
      const { refreshFromIam } = await import("@/lib/tagex/session");
      const ok = await refreshFromIam(user.id, membership.company_id, user.email ?? "").catch(() => true);
      if (!ok) {
        await supabase.auth.signOut();
        redirect("/login?message=" + encodeURIComponent("Your Tagex account no longer has access. Contact an administrator."));
      }
      membership = (await load()) ?? membership;
    }
  }

  const raw = membership.companies as unknown;
  const company = (Array.isArray(raw) ? raw[0] : raw) as { name: string; modules: string[] } | null;
  const role = membership.role as Role;
  const permissions = (membership.permissions ?? null) as Permissions | null;
  const { data: billingRow } = await supabase.from("company_billing").select("*").eq("company_id", membership.company_id).maybeSingle();
  const billing = { ...billingState((billingRow as BillingRow | null) ?? null, todayISO()), row: (billingRow as BillingRow | null) ?? null };
  const baseCan = buildCan(role, permissions);

  return {
    supabase,
    userId: user.id,
    email: user.email ?? "",
    companyId: membership.company_id as string,
    companyName: company?.name ?? "Your company",
    modules: company?.modules ?? ["schedule", "deliver"],
    role,
    roleLabel: (membership.role_label as string | null) ?? role.charAt(0).toUpperCase() + role.slice(1),
    fullName: (membership.full_name as string | null) ?? null,
    source: membership.source === "tagex_iam" || membership.source === "directory" ? membership.source : "synxcro",
    canManageUsers: membership.permissions ? membership.can_manage_users === true : role === "owner" || role === "office",
    can: (area: Area, op: Op) => (billing.phase === "read_only" && op !== "view" ? false : baseCan(area, op)),
    billingAdmin: role === "owner" || membership.can_manage_users === true,
    billing,
    hidden: buildHidden(permissions),
  };
}

export const MODULES = [
  { key: "schedule", label: "Schedule", href: "/app/schedule", ready: true, area: "jobs" as Area, blurb: "Every crew, every site, on one calendar." },
  { key: "deliver", label: "Deliver", href: "/app/deliver", ready: true, area: "deliveries" as Area, blurb: "Dispatch to on-site sign-off." },
  { key: "projects", label: "Projects", href: "/app/projects", ready: false, area: null, blurb: "Residential and commercial project control." },
  { key: "other-requests", label: "Other requests", href: "/app/other-requests", ready: false, area: null, blurb: "Tools, PPE, training and stationery that belong to no job." },
  { key: "expenses", label: "Expenses", href: "/app/expenses", ready: false, area: null, blurb: "Field expenses against the job." },
  { key: "docs", label: "Docs", href: "/app/docs", ready: false, area: null, blurb: "Job cards, delivery notes and reports." },
] as const;

export function formatDate(d: string | null | undefined) {
  if (!d) return "No date";
  const date = new Date(d + "T00:00:00");
  return date.toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short" });
}

export function todayISO() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
}
