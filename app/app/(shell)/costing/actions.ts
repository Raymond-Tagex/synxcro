"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/company";
import { COST_CATEGORIES, parseAmount } from "@/lib/finance/costing-math";
import { audit } from "@/lib/tagex/session";
import { actorName } from "@/lib/warehouse/slips";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}`);

async function job(ctx: Awaited<ReturnType<typeof getContext>>, id: string, path: string) {
  const { data } = await ctx.supabase.from("jobs").select("id, jc_number, title").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!data) back("/app/costing", "That job card was not found.");
  return data as any;
}
const label = (j: any) => j.jc_number || j.title;

/** Budget and the client's quote (project value), ex VAT. */
export async function saveJobCosting(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "job_id");
  const path = `/app/costing/${id}`;
  if (!ctx.can("costing", "edit")) back(path, "Your role can't set budgets or quotes.");
  const j = await job(ctx, id, path);
  const budget = parseAmount(str(formData, "budget"));
  const quoted = parseAmount(str(formData, "project_value"));
  if (!budget.ok) back(path, "The budget is an amount in rand, ex VAT.");
  if (!quoted.ok) back(path, "The client's quote is an amount in rand, ex VAT.");
  const { error } = await ctx.supabase.from("job_costing").upsert(
    {
      job_id: id,
      company_id: ctx.companyId,
      budget: (budget as any).value,
      project_value: (quoted as any).value,
      notes: str(formData, "notes") || null,
      updated_by: actorName(ctx),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "job_id" },
  );
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Costing ${label(j)}: budget ${(budget as any).value ?? "—"}, quote ${(quoted as any).value ?? "—"}`, result: "Allowed" });
  revalidatePath("/app/costing");
  revalidatePath(path);
  back(path, "Budget and quote saved.");
}

/** Another cost on the job: labour, transport, accommodation, rental or other, ex VAT. */
export async function addCostEntry(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "job_id");
  const path = `/app/costing/${id}`;
  if (!ctx.can("costing", "edit")) back(path, "Your role can't enter costs.");
  const j = await job(ctx, id, path);
  const category = str(formData, "category");
  if (!(COST_CATEGORIES as readonly string[]).includes(category)) back(path, "Choose what the cost is for.");
  const description = str(formData, "description").slice(0, 200);
  if (description.length < 2) back(path, "Describe the cost.");
  const amount = parseAmount(str(formData, "amount"));
  if (!amount.ok || (amount as any).value === null) back(path, "The amount is in rand, ex VAT, 0 or more.");
  const date = str(formData, "cost_date");
  const { error } = await ctx.supabase.from("job_cost_entries").insert({
    company_id: ctx.companyId,
    job_id: id,
    cost_date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
    category,
    description,
    amount: (amount as any).value,
    entered_by: actorName(ctx),
  });
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Costing ${label(j)}: ${category} ${(amount as any).value} added`, result: "Allowed" });
  revalidatePath("/app/costing");
  revalidatePath(path);
  back(path, `${category} cost added.`);
}

/** A cost entered by mistake is voided with a reason, never deleted. */
export async function voidCostEntry(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "job_id");
  const path = `/app/costing/${id}`;
  if (!ctx.can("costing", "edit")) back(path, "Your role can't change costs.");
  const j = await job(ctx, id, path);
  const why = str(formData, "reason");
  if (why.length < 6) back(path, "Say why the cost is voided.");
  const { data, error } = await ctx.supabase
    .from("job_cost_entries")
    .update({ voided: true, void_reason: why, voided_by: actorName(ctx), voided_at: new Date().toISOString() })
    .eq("id", str(formData, "entry_id"))
    .eq("job_id", id)
    .eq("company_id", ctx.companyId)
    .eq("voided", false)
    .select("category, amount")
    .maybeSingle();
  if (error) back(path, error.message);
  if (!data) back(path, "That cost was not found, or is already voided.");
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Costing ${label(j)}: ${(data as any).category} ${(data as any).amount} voided`, result: "Allowed", reason: why });
  revalidatePath("/app/costing");
  revalidatePath(path);
  back(path, "Cost voided.");
}
