"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/company";
import { nextNumber } from "@/lib/numbers";

const STATUSES = ["planned", "in_progress", "done", "cancelled"];
const TYPES = ["om", "ci", "residential", "general"];

export async function createJob(formData: FormData) {
  const { supabase, companyId, can, canManageUsers } = await getContext();
  if (!can("jobs", "create")) redirect("/app/schedule?message=" + encodeURIComponent("Your role can't add jobs."));
  // Job card numbers are issued automatically. Only an Admin may type one (e.g. an existing Tagex job card).
  const typed = String(formData.get("jc_number") ?? "").trim().toUpperCase();
  const jcNumber = canManageUsers && typed ? typed : await nextNumber(companyId, "JC");
  const title = String(formData.get("title") ?? "").trim();
  const jobType = String(formData.get("job_type") ?? "general");
  if (!title) redirect("/app/schedule?message=" + encodeURIComponent("Give the job a title."));
  const { error } = await supabase.from("jobs").insert({
    company_id: companyId,
    jc_number: jcNumber,
    title,
    job_type: TYPES.includes(jobType) ? jobType : "general",
    site_id: String(formData.get("site_id") ?? "") || null,
    scheduled_date: String(formData.get("scheduled_date") ?? "") || null,
    start_time: String(formData.get("start_time") ?? "") || null,
    crew: String(formData.get("crew") ?? "").trim() || null,
    notes: String(formData.get("notes") ?? "").trim() || null,
  });
  if (error) redirect("/app/schedule?message=" + encodeURIComponent(error.code === "23505" ? `Job card ${jcNumber} already exists.` : error.message));
  revalidatePath("/app/schedule");
  revalidatePath("/app");
  redirect("/app/schedule?message=" + encodeURIComponent(`Job card ${jcNumber} added.`));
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
