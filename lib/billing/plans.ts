/**
 * SYNxCRO plans and prices (the commercial plan, 28 November 2026). Prices are per month in rand cents, excl. VAT.
 * Annual prepay: 12 months for the price of 10. VAT at 15% is added. Pure functions: no database, testable alone.
 */

export const PLANS = {
  starter: { label: "Starter", users: 10, monthlyCents: 250000, blurb: "Up to 10 users. Schedule and Deliver." },
  pro: { label: "Pro", users: 30, monthlyCents: 650000, blurb: "Up to 30 users. Every module." },
  enterprise: { label: "Enterprise", users: null as number | null, monthlyCents: 1500000, blurb: "30+ users and branches, custom workflows, SLA, data export." },
} as const;
export type PlanKey = keyof typeof PLANS;
export type Interval = "monthly" | "annual";
export const PLAN_KEYS = Object.keys(PLANS) as PlanKey[];
export const VAT_RATE = 0.15;
export const GRACE_DAYS = 7;
export const WARN_DAYS = 7;
export const EXTRA_USER_CENTS = 15000;

export const isPlan = (p: string): p is PlanKey => p in PLANS;
export const isInterval = (i: string): i is Interval => i === "monthly" || i === "annual";

export type Quote = { plan: PlanKey; interval: Interval; months: number; chargedMonths: number; baseCents: number; discountPct: number; discountCents: number; subtotalCents: number; vatCents: number; totalCents: number };

/** What a period costs: base, the discount when one is running today, VAT, and the total Paystack charges. */
export function quote(plan: PlanKey, interval: Interval, discount: { pct: number; until: string | null }, today: string): Quote {
  const months = interval === "annual" ? 12 : 1;
  const chargedMonths = interval === "annual" ? 10 : 1;
  const baseCents = PLANS[plan].monthlyCents * chargedMonths;
  const discountPct = discount.pct > 0 && (!discount.until || discount.until >= today) ? discount.pct : 0;
  const discountCents = Math.round((baseCents * discountPct) / 100);
  const subtotalCents = baseCents - discountCents;
  const vatCents = Math.round(subtotalCents * VAT_RATE);
  return { plan, interval, months, chargedMonths, baseCents, discountPct, discountCents, subtotalCents, vatCents, totalCents: subtotalCents + vatCents };
}

export const rand = (cents: number) => `R${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const DAY = 86400000;
export const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY);
/** The same day n months on (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(d: string, n: number) {
  const [y, m, day] = d.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString().slice(0, 10);
}

export type BillingRow = { plan: string; billing_interval: string; trial_ends: string | null; paid_until: string | null; complimentary: boolean; discount_pct: number | string; discount_until: string | null; discount_note: string | null };
export type Phase = "ok" | "due_soon" | "grace" | "read_only" | "complimentary" | "none";
export type BillingState = { phase: Phase; endsOn: string | null; daysLeft: number | null; readOnlyFrom: string | null; inTrial: boolean };

/**
 * Where a company stands today. Paid up to the later of trial end and paid-until; warned in the last 7 days;
 * 7 days' grace after that; then read-only (public.billing_locked says the same in the database).
 */
export function billingState(b: BillingRow | null, today: string): BillingState {
  if (!b) return { phase: "none", endsOn: null, daysLeft: null, readOnlyFrom: null, inTrial: false };
  if (b.complimentary) return { phase: "complimentary", endsOn: null, daysLeft: null, readOnlyFrom: null, inTrial: false };
  const ends = [b.trial_ends, b.paid_until].filter(Boolean).sort().pop() ?? null;
  if (!ends) return { phase: "read_only", endsOn: null, daysLeft: null, readOnlyFrom: today, inTrial: false };
  const daysLeft = daysBetween(today, ends);
  const readOnlyFrom = addDays(ends, GRACE_DAYS + 1);
  const inTrial = !!b.trial_ends && b.trial_ends === ends && (!b.paid_until || b.paid_until < b.trial_ends);
  const phase: Phase = daysLeft >= WARN_DAYS + 1 ? "ok" : daysLeft >= 0 ? "due_soon" : today < readOnlyFrom ? "grace" : "read_only";
  return { phase, endsOn: ends, daysLeft, readOnlyFrom, inTrial };
}

/** The period a payment made today buys: from the day after the current paid time (or today), for `months`. */
export function nextPeriod(b: BillingRow | null, months: number, today: string) {
  const ends = b ? [b.trial_ends, b.paid_until].filter(Boolean).sort().pop() ?? null : null;
  const from = ends && ends >= today ? addDays(ends, 1) : today;
  return { from, to: addDays(addMonths(from, months), -1) };
}
