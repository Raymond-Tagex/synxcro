"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/company";

const STATUSES = ["planned", "in_progress", "done", "cancelled"];
const TYPES = ["om", "ci", "residential", "general"];

export async function createJob(formData: FormData) {
  const { supabase, companyId, can } = await getContext();
  if (!can("jobs", "create")) redirect("/app/schedule?message=" + encodeURIComponent("Your role can't add jobs."));
  const title = String(formData.get("title") ?? "").trim();
  const jobType = String(formData.get("job_type") ?? "general");
  if (!title) redirect("/app/schedule?message=" + encodeURIComponent("Give the job a title."));
  const { error } = await supabase.from("jobs").insert({
    company_id: companyId,
    title,
    job_type: TYPES.includes(jobType) ? jobType : "general",
    site_id: String(formData.get("site_id") ?? "") || null,
    scheduled_date: String(formData.get("scheduled_date") ?? "") || null,
    start_time: String(formData.get("start_time") ?? "") || null,
    crew: String(formData.get("crew") ?? "").trim() || null,
    notes: String(formData.get("notes") ?? "").trim() || null,
  });
  if (error) redirect("/app/schedule?message=" + encodeURIComponent(error.message));
  revalidatePath("/app/schedule");
  revalidatePath("/app");
  redirect("/app/schedule");
}

export async function setJobStatus(formData: FormData) {
  const { supabase, companyId, can } = await getContext();
  if (!can("jobs", "edit")) return;
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!id || !STATUSES.includes(status)) return;
  await supabase.from("jobs").update({ status }).eq("id", id).eq("company_id", companyId);
  revalidatePath("/app/schedule");
  revalidatePath("/app");
}
