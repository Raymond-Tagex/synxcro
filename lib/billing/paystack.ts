import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { nextPeriod, type BillingRow } from "@/lib/billing/plans";

/**
 * Paystack, server side only. The secret key comes from the PAYSTACK_SECRET_KEY environment variable (set in Vercel,
 * never in code). Every payment is checked with Paystack itself before it counts: the browser's word is never taken.
 */
const API = "https://api.paystack.co";
const secret = () => process.env.PAYSTACK_SECRET_KEY ?? "";
export const paystackReady = () => secret().length > 10;

async function call(path: string, init?: RequestInit) {
  const res = await fetch(API + path, {
    ...init,
    headers: { Authorization: `Bearer ${secret()}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.status === false) throw new Error(body?.message || `Paystack said ${res.status}`);
  return body.data;
}

/** Start a payment: Paystack returns the page the payer is sent to (card, EFT, etc.). */
export async function initializePayment(p: { email: string; amountCents: number; reference: string; callbackUrl: string; metadata: Record<string, unknown> }) {
  const data = await call("/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({ email: p.email, amount: p.amountCents, currency: "ZAR", reference: p.reference, callback_url: p.callbackUrl, metadata: p.metadata }),
  });
  return data.authorization_url as string;
}

/** The webhook's signature: HMAC SHA-512 of the raw body with the secret key. */
export function signatureOk(raw: string, signature: string | null) {
  if (!signature || !paystackReady()) return false;
  const want = Buffer.from(createHmac("sha512", secret()).update(raw).digest("hex"));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

const today = () => new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 10);

/**
 * Ask Paystack how a payment went and record it. Success counts only when the amount and currency match what we
 * asked for; it extends the company's paid time once (a payment already recorded is not applied twice).
 */
export async function verifyAndApply(reference: string): Promise<{ status: string; message: string }> {
  const admin = createAdminClient();
  const { data: pay } = await admin.from("billing_payments").select("*").eq("reference", reference).maybeSingle();
  if (!pay) return { status: "unknown", message: "That payment was not found." };
  if (pay.status === "success") return { status: "success", message: "Payment received." };
  if (!paystackReady()) return { status: pay.status, message: "Online payment is not switched on yet." };

  let tx: any;
  try {
    tx = await call(`/transaction/verify/${encodeURIComponent(reference)}`);
  } catch (e) {
    return { status: pay.status, message: `Could not check the payment with Paystack: ${(e as Error).message}` };
  }
  if (tx.status !== "success") {
    if (["failed", "abandoned"].includes(tx.status)) {
      await admin.from("billing_payments").update({ status: tx.status, gateway_message: tx.gateway_response ?? null }).eq("id", pay.id).eq("status", "pending");
    }
    return { status: tx.status, message: tx.status === "abandoned" ? "The payment was not completed." : `The payment did not go through${tx.gateway_response ? `: ${tx.gateway_response}` : "."}` };
  }
  if (Number(tx.amount) !== Number(pay.amount_cents) || String(tx.currency).toUpperCase() !== pay.currency) {
    await admin.from("billing_payments").update({ gateway_message: `Amount mismatch: paid ${tx.amount} ${tx.currency}` }).eq("id", pay.id);
    return { status: "pending", message: "The amount paid does not match the invoice. We will sort it out with you." };
  }

  const { data: b } = await admin.from("company_billing").select("*").eq("company_id", pay.company_id).maybeSingle();
  const period = nextPeriod(b as BillingRow | null, pay.months, today());
  // Claim the payment first: only one caller (webhook or return page) moves it from pending, so time is added once.
  const { data: claimed } = await admin
    .from("billing_payments")
    // A Paystack test-key payment moves no money: say so on the record, so it is never mistaken for a real one.
    .update({ status: "success", paystack_id: tx.id ?? null, channel: tx.channel ?? null, paid_at: tx.paid_at ?? new Date().toISOString(), gateway_message: `${tx.domain === "test" ? "Paystack TEST mode: no money moved. " : ""}${tx.gateway_response ?? ""}`.trim() || null, period_from: period.from, period_to: period.to })
    .eq("id", pay.id)
    .in("status", ["pending", "failed", "abandoned"])
    .select("id");
  if (!claimed?.length) return { status: "success", message: "Payment received." };
  await admin
    .from("company_billing")
    .upsert({ company_id: pay.company_id, plan: pay.plan, billing_interval: pay.billing_interval, paid_until: period.to, updated_at: new Date().toISOString() }, { onConflict: "company_id" });
  return { status: "success", message: `Payment received. Paid up to ${period.to}.` };
}
