import { notFound } from "next/navigation";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext, todayISO } from "@/lib/company";
import { paystackReady, verifyAndApply } from "@/lib/billing/paystack";
import { EXTRA_USER_CENTS, GRACE_DAYS, PLANS, PLAN_KEYS, isPlan, quote, rand } from "@/lib/billing/plans";
import { startPayment } from "./actions";

export const metadata = { title: "Billing" };

const PHASE: Record<string, { word: string; tone: string }> = {
  ok: { word: "Paid up", tone: "done" },
  due_soon: { word: "Due soon", tone: "partial" },
  grace: { word: "Overdue", tone: "failed" },
  read_only: { word: "Read-only until paid", tone: "failed" },
  complimentary: { word: "Complimentary", tone: "done" },
  none: { word: "Not set up", tone: "pending" },
};
const PAY_TONE: Record<string, string> = { success: "done", pending: "pending", failed: "failed", abandoned: "cancelled" };

/** The company's SYNxCRO subscription: where it stands, what each plan costs, and paying through Paystack. */
export default async function BillingPage({ searchParams }: { searchParams: Promise<{ message?: string; reference?: string | string[]; trxref?: string | string[] }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  if (!ctx.billingAdmin) notFound();
  // Back from Paystack: confirm with Paystack straight away (the webhook may not have arrived yet).
  // Paystack appends ?trxref=…&reference=…; take the first value whichever way it arrives.
  const first = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v);
  const ref = first(sp.reference) ?? first(sp.trxref);
  const returned = ref && /^SYNX-[A-Z0-9-]+$/.test(ref) ? await verifyAndApply(ref) : null;
  const fresh = returned ? await getContext() : ctx;
  const b = fresh.billing;
  const row = b.row;
  const today = todayISO();
  const discount = { pct: Number(row?.discount_pct ?? 0), until: row?.discount_until ?? null };
  const current = row && isPlan(row.plan) ? row.plan : "starter";
  const [{ data: payments }, { count: people }] = await Promise.all([
    ctx.supabase.from("billing_payments").select("*").eq("company_id", ctx.companyId).order("created_at", { ascending: false }).limit(50),
    ctx.supabase.from("memberships").select("user_id", { count: "exact", head: true }).eq("company_id", ctx.companyId),
  ]);
  // In the free period, "Paid up" would be wrong: say what it is.
  const st = b.inTrial && b.phase === "ok" ? { word: "Free period", tone: "in_progress" } : b.inTrial && b.phase === "due_soon" ? { word: "Free period ending", tone: "partial" } : PHASE[b.phase];
  const limit = PLANS[current].users;
  const ready = paystackReady();

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Account</p>
          <h1>Billing</h1>
          <p className="muted">Your SYNxCRO subscription for {ctx.companyName}. Prices in rand; VAT at 15% is added.</p>
        </div>
      </div>
      {returned && <p className={`notice${returned.status === "success" ? "" : " error"}`}>{returned.message}</p>}
      {sp.message && <p className="notice">{sp.message}</p>}

      <section className="card stack" style={{ gap: 8 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>{PLANS[current].label} plan{row ? ` · paid ${row.billing_interval === "annual" ? "yearly" : "monthly"}` : ""}</h2>
          <span className={`pill ${st.tone}`}>{st.word}</span>
        </div>
        <div className="grid cols-3 small">
          <div><span className="label">{b.inTrial ? "Free until" : "Paid up to"}</span><div>{b.phase === "complimentary" ? "No end date" : b.endsOn ?? "—"}</div></div>
          <div><span className="label">Read-only from</span><div>{b.phase === "complimentary" || !b.readOnlyFrom ? "—" : `${b.readOnlyFrom} (if unpaid)`}</div></div>
          <div><span className="label">People</span><div>{people ?? 0}{limit ? ` of ${limit} on this plan` : ""}</div></div>
        </div>
        {discount.pct > 0 && (!discount.until || discount.until >= today) && (
          <p className="small" style={{ margin: 0 }}><strong>{discount.pct}% off</strong>{discount.until ? ` until ${discount.until}` : ""}{row?.discount_note ? ` · ${row.discount_note}` : ""}</p>
        )}
        {b.phase === "read_only" && <p className="notice error" style={{ margin: 0 }}>SYNxCRO is read-only for {ctx.companyName}: everyone can still view, print and export, but nothing can be added or changed until it is paid.</p>}
        {limit && (people ?? 0) > limit && <p className="small" style={{ margin: 0 }}>You have more people than the plan includes: {rand(EXTRA_USER_CENTS)} per extra person a month (invoiced separately), or move to a bigger plan.</p>}
      </section>

      {b.phase !== "complimentary" && (
        <section className="stack">
          <h2>Pay</h2>
          {!ready && <p className="notice">Online payment is not switched on yet. Contact SYNxCRO to pay by EFT; your paid date is updated by hand.</p>}
          <div className="grid cols-3">
            {PLAN_KEYS.map((k) => {
              const m = quote(k, "monthly", discount, today);
              const y = quote(k, "annual", discount, today);
              return (
                <div key={k} className="card stack" style={k === current ? { outline: "2px solid var(--circuit)" } : undefined}>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <h3 style={{ margin: 0 }}>{PLANS[k].label}</h3>
                    {k === current && <span className="pill in_progress">Current</span>}
                  </div>
                  <p className="small muted" style={{ margin: 0 }}>{PLANS[k].blurb}</p>
                  <p style={{ margin: 0 }}>
                    <strong className="num">{rand(m.subtotalCents)}</strong> <span className="small muted">a month excl. VAT</span>
                    {m.discountPct > 0 && <span className="small muted"> (was {rand(m.baseCents)})</span>}
                  </p>
                  <p className="small muted" style={{ margin: 0 }}>Monthly: {rand(m.totalCents)} incl. VAT · Yearly: {rand(y.totalCents)} incl. VAT (2 months free)</p>
                  {k === "enterprise" && <p className="small muted" style={{ margin: 0 }}>From this price; larger setups are quoted.</p>}
                  {ready && (
                    <div className="row">
                      {(["monthly", "annual"] as const).map((i) => (
                        <form key={i} action={startPayment}>
                          <input type="hidden" name="plan" value={k} />
                          <input type="hidden" name="interval" value={i} />
                          <SubmitButton className={`btn small ${k === current && i === (row?.billing_interval ?? "monthly") ? "primary" : "ghost"}`} pendingText="Opening Paystack…">
                            Pay {i === "monthly" ? "a month" : "a year"}
                          </SubmitButton>
                        </form>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            Payment is by card or EFT through Paystack. A payment adds a month (or a year) from the day your paid time ends, so paying early loses nothing.
            If a payment is missed, there is a {GRACE_DAYS}-day grace period before SYNxCRO turns read-only.
          </p>
        </section>
      )}

      <section className="stack">
        <h2>Payments</h2>
        <div className="tablewrap">
          <table className="list">
            <thead><tr><th>Date</th><th>Reference</th><th>Plan</th><th>Period</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody>
              {(payments ?? []).length === 0 && <tr><td colSpan={6} className="muted">No payments yet.</td></tr>}
              {((payments ?? []) as any[]).map((p) => (
                <tr key={p.id}>
                  <td className="small">{new Date(p.paid_at ?? p.created_at).toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" })}</td>
                  <td className="small">{p.reference}</td>
                  <td className="small">{PLANS[p.plan as keyof typeof PLANS]?.label ?? p.plan} · {p.billing_interval === "annual" ? "year" : "month"}</td>
                  <td className="small">{p.period_from ? `${p.period_from} to ${p.period_to}` : "—"}</td>
                  <td className="num">{rand(Number(p.amount_cents))}<div className="small muted">incl. {rand(Number(p.vat_cents))} VAT</div></td>
                  <td><span className={`pill ${PAY_TONE[p.status] ?? ""}`}>{p.status === "success" ? (/test/i.test(p.gateway_message ?? "") ? "Paid (test)" : "Paid") : p.status === "pending" ? "Not completed" : p.status === "failed" ? "Failed" : "Abandoned"}</span>{p.gateway_message && (p.status !== "success" || /test|revers/i.test(p.gateway_message)) ? <div className="small muted">{p.gateway_message}</div> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
