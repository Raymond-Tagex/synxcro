"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function createCompany(formData: FormData) {
  const name = String(formData.get("company") ?? "").trim();
  const fullName = String(formData.get("full_name") ?? "").trim();
  if (name.length < 2) redirect("/app/onboarding?message=" + encodeURIComponent("Enter your company name."));
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_company", { p_name: name, p_full_name: fullName });
  if (error) redirect("/app/onboarding?message=" + encodeURIComponent(error.message));
  redirect("/app");
}
