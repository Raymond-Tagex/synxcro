"use server";

import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/company";
import { initializePayment, paystackReady } from "@/lib/billing/paystack";
import { PLANS, isInterval, isPlan, quote } from "@/lib/billing/plans";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/tagex/session";
import { actorName } from "@/lib/warehouse/slips";

const back = (text: string) => redirect(`/app/billing?message=${encodeURIComponent(text)}`);

/**
 * Pay for a plan: the price is worked out here (never sent by the browser), recorded as a pending payment, and the
 * payer is sent to Paystack. The payment counts only once Paystack confirms it (webhook or the return page).
 */
export async function startPayment(formData: FormData) {
  const ctx = await getContext();
  if (!ctx.billingAdmin) back("Only the owner or an Admin can pay for SYNxCRO.");
  if (!paystackReady()) back("Online payment is not switched on yet. Contact SYNxCRO to pay by EFT.");
  const plan = String(formData.get("plan") ?? "");
  const interval = String(formData.get("interval") ?? "");
  if (!isPlan(plan) || !isInterval(interval)) back("Choose a plan and how often to pay.");
  const row = ctx.billing.row;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
  const q = quote(plan as keyof typeof PLANS, interval as "monthly" | "annual", { pct: Number(row?.discount_pct ?? 0), until: row?.discount_until ?? null }, today);
  const reference = `SYNX-${Date.now().toString(36).toUpperCase()}-${randomBytes(3).toString("hex").toUpperCase()}`;
  const admin = createAdminClient();
  const { error } = await admin.from("billing_payments").insert({
    company_id: ctx.companyId, reference, plan, billing_interval: interval, months: q.months,
    subtotal_cents: q.subtotalCents, discount_cents: q.discountCents, vat_cents: q.vatCents, amount_cents: q.totalCents,
    initiated_by_email: ctx.email, initiated_by_name: actorName(ctx),
  });
  if (error) back(error.message);
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  let url = "";
  try {
    url = await initializePayment({
      email: (row as any)?.billing_email || ctx.email,
      amountCents: q.totalCents,
      reference,
      callbackUrl: `${origin}/app/billing`, // Paystack adds ?trxref=…&reference=…
      metadata: { company_id: ctx.companyId, company: ctx.companyName, plan, interval },
    });
  } catch (e) {
    await admin.from("billing_payments").update({ status: "failed", gateway_message: (e as Error).message }).eq("reference", reference);
    back(`Paystack could not start the payment: ${(e as Error).message}`);
  }
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Started payment ${reference}: ${PLANS[plan as keyof typeof PLANS].label} ${interval}, ${q.totalCents / 100} ZAR`, result: "Allowed" });
  redirect(url);
}
