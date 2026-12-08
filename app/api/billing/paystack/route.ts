import { NextResponse } from "next/server";
import { signatureOk, verifyAndApply } from "@/lib/billing/paystack";

/**
 * Paystack webhook (set in the Paystack dashboard: https://synxcro.vercel.app/api/billing/paystack). The signature is
 * checked, and even then the payment is re-read from Paystack before it counts. Always answers 200 to a signed call
 * so Paystack does not keep retrying one we have already handled.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!signatureOk(raw, req.headers.get("x-paystack-signature"))) {
    console.warn("[paystack webhook] refused: signature missing or wrong");
    return new NextResponse("Bad signature", { status: 401 });
  }
  let event: any = null;
  try {
    event = JSON.parse(raw);
  } catch {
    return new NextResponse("ok");
  }
  const reference = event?.data?.reference;
  if (typeof reference === "string" && reference.startsWith("SYNX-") && ["charge.success", "charge.failed"].includes(event?.event)) {
    const r = await verifyAndApply(reference).catch((e) => ({ status: "error", message: (e as Error).message }));
    console.log(`[paystack webhook] ${event.event} ${reference}: ${r.status} (${r.message})`);
  }
  return new NextResponse("ok");
}
