"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/company";
import { nextNumber } from "@/lib/numbers";

const STATUSES = ["planned", "in_progress", "done", "cancelled"];
const TYPES = ["om", "ci", "residential", "general"];
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}`);

/** A job card. Its time on site is booked as visits (Schedule); a job card has none until one is booked. */
export async function createJob(formData: FormData) {
  const { supabase, companyId, can, canManageUsers } = await getContext();
  if (!can("jobs", "create")) back("/app/schedule/jobs", "Your role can't add job cards.");
  // Job card numbers are issued automatically. Only an Admin may type one (e.g. an existing Tagex job card).
  const typed = String(formData.get("jc_number") ?? "").trim().toUpperCase();
  const jcNumber = canManageUsers && typed ? typed : await nextNumber(companyId, "JC");
  const title = String(formData.get("title") ?? "").trim();
  const jobType = String(formData.get("job_type") ?? "general");
  if (!title) back("/app/schedule/jobs", "Give the job card a title.");
  const { data, error } = await supabase
    .from("jobs")
    .insert({
      company_id: companyId,
      jc_number: jcNumber,
      title,
      job_type: TYPES.includes(jobType) ? jobType : "general",
      site_id: String(formData.get("site_id") ?? "") || null,
      notes: String(formData.get("notes") ?? "").trim() || null,
    })
    .select("id")
    .single();
  if (error || !data) back("/app/schedule/jobs", error?.code === "23505" ? `Job card ${jcNumber} already exists.` : error?.message ?? "Could not add the job card.");
  revalidatePath("/app/schedule/jobs");
  back(`/app/schedule/jobs/${data!.id}`, `Job card ${jcNumber} added. Book its first visit with Book a visit.`);
}

export async function setJobStatus(formData: FormData) {
  const { supabase, companyId, can } = await getContext();
  const id = String(formData.get("id") ?? "");
  const path = `/app/schedule/jobs/${id}`;
  if (!can("jobs", "edit")) back(path, "Your role can't change job cards.");
  const status = String(formData.get("status") ?? "");
  if (!id || !STATUSES.includes(status)) back(path, "Unknown status.");
  const { error } = await supabase.from("jobs").update({ status }).eq("id", id).eq("company_id", companyId);
  if (error) back(path, error.message);
  revalidatePath("/app/schedule/jobs");
  revalidatePath(path);
  revalidatePath("/app");
  back(path, "Job card status saved.");
}
