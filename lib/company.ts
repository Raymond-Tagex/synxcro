import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Role = "owner" | "office" | "field" | "viewer";

export type Context = {
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
  email: string;
  companyId: string;
  companyName: string;
  modules: string[];
  role: Role;
  fullName: string | null;
};

/** The signed-in user and their company. Sends them to login or onboarding if either is missing. */
export async function getContext(): Promise<Context> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: membership } = await supabase
    .from("memberships")
    .select("company_id, role, full_name, companies(name, modules)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!membership) redirect("/app/onboarding");

  // Supabase returns the joined company as an object (or an array on older clients).
  const raw = membership.companies as unknown;
  const company = (Array.isArray(raw) ? raw[0] : raw) as { name: string; modules: string[] } | null;

  return {
    supabase,
    userId: user.id,
    email: user.email ?? "",
    companyId: membership.company_id as string,
    companyName: company?.name ?? "Your company",
    modules: company?.modules ?? ["schedule", "deliver"],
    role: membership.role as Role,
    fullName: (membership.full_name as string | null) ?? null,
  };
}

export const MODULES = [
  { key: "schedule", label: "Schedule", href: "/app/schedule", ready: true, blurb: "Every crew, every site, on one calendar." },
  { key: "deliver", label: "Deliver", href: "/app/deliver", ready: true, blurb: "Dispatch to on-site sign-off." },
  { key: "projects", label: "Projects", href: "/app/projects", ready: false, blurb: "Residential and commercial project control." },
  { key: "returns", label: "Returns", href: "/app/returns", ready: false, blurb: "RMA tracking from site to supplier." },
  { key: "expenses", label: "Expenses", href: "/app/expenses", ready: false, blurb: "Field expenses against the job." },
  { key: "docs", label: "Docs", href: "/app/docs", ready: false, blurb: "Job cards, delivery notes and reports." },
] as const;

export function formatDate(d: string | null | undefined) {
  if (!d) return "No date";
  const date = new Date(d + "T00:00:00");
  return date.toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short" });
}

export function todayISO() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
}
