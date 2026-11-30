"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getContext, type Context } from "@/lib/company";
import { nextNumber } from "@/lib/numbers";
import { audit } from "@/lib/tagex/session";
import { actorName, appendNote, entered, stamp } from "@/lib/warehouse/slips";
import { CONDITIONS, DISPOSITIONS, RETURNABLE_DN, RETURN_REASONS, q, r2, rand } from "@/lib/warehouse/returns";
import { loadReturnable } from "@/lib/warehouse/returns-data";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}`);
const same = (a?: string | null, b?: string | null) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

async function load(ctx: Context, id: string) {
  const { data: ret } = await ctx.supabase.from("stock_returns").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!ret) notFound();
  const { data: lines } = await ctx.supabase.from("stock_return_lines").select("*").eq("return_id", id).order("line_no");
  return { ret: ret as any, lines: (lines ?? []) as any[] };
}

function refresh(id?: string, deliveryId?: string) {
  revalidatePath("/app/returns");
  if (id) revalidatePath(`/app/returns/${id}`);
  if (deliveryId) revalidatePath(`/app/deliver/${deliveryId}`);
}

/** Raise a return against a delivery note that reached site. */
export async function createReturn(formData: FormData) {
  const ctx = await getContext();
  const dnId = str(formData, "delivery_id");
  const path = `/app/returns/new?dn=${dnId}`;
  if (!ctx.can("returns", "create")) back("/app/returns", "Your role can't raise stock returns.");
  const found = await loadReturnable(ctx, dnId);
  if (!found) back("/app/returns/new", "Choose the delivery note the stock came back from.");
  const { note, lines } = found!;
  if (!RETURNABLE_DN.includes(note.status)) back(path, `${note.dn_number} is ${note.status}. Stock is returned against a note that reached site: ${RETURNABLE_DN.join(", ")}.`);

  const reason = str(formData, "reason");
  if (!RETURN_REASONS.includes(reason as any)) back(path, "Choose why the stock is coming back.");
  const returnedBy = str(formData, "returned_by").slice(0, 120);
  if (returnedBy.length < 2) back(path, "Say who brought the stock back.");

  const take: { l: (typeof lines)[number]; qty: number; note: string }[] = [];
  for (const l of lines) {
    const raw = str(formData, `qty_${l.id}`).replace(",", ".");
    if (!entered(raw)) continue;
    const qty = Number(raw);
    const name = l.code || l.description;
    if (!Number.isFinite(qty) || qty < 0) back(path, `${name}: give a quantity of 0 or more.`);
    if (qty === 0) continue;
    if (q(qty) > l.left) back(path, `${name}: ${q(qty)} can't come back. ${l.delivered} was delivered and ${l.returned} is already on other returns, so ${l.left} is left.`);
    take.push({ l, qty: q(qty), note: str(formData, `note_${l.id}`).slice(0, 200) });
  }
  if (!take.length) back(path, "Enter a quantity on at least one line.");

  const number = await nextNumber(ctx.companyId, "SRN");
  const who = actorName(ctx);
  const site = Array.isArray(note.sites) ? note.sites[0] : note.sites;
  const { data: ret, error } = await ctx.supabase
    .from("stock_returns")
    .insert({
      company_id: ctx.companyId,
      number,
      status: "Submitted",
      delivery_id: note.id,
      dn_number: note.dn_number,
      job_id: note.job_id,
      client_id: note.client_id,
      site_name: site?.name ?? note.site_name ?? null,
      reason,
      returned_by: returnedBy,
      notes: str(formData, "notes").slice(0, 2000) || null,
      raised_by_email: ctx.email,
      raised_by_name: who,
      log: `${stamp()} · ${who}: raised against ${note.dn_number}, ${take.length} line${take.length === 1 ? "" : "s"}. Reason: ${reason}.`,
    })
    .select("id")
    .single();
  if (error || !ret) back(path, error?.message ?? "Could not save the return.");

  const { error: lineError } = await ctx.supabase.from("stock_return_lines").insert(
    take.map(({ l, qty, note: lineNote }, i) => ({
      company_id: ctx.companyId,
      return_id: ret!.id,
      delivery_item_id: l.id,
      line_no: i + 1,
      stock_item_id: l.stock_item_id,
      code: l.code,
      description: l.description,
      unit: l.unit,
      serial_number: l.serial_number,
      qty_delivered: l.delivered,
      qty_returned: qty,
      unit_cost: l.unit_cost,
      line_note: lineNote || null,
    })),
  );
  if (lineError) back(`/app/returns/${ret!.id}`, `The return was saved but its lines were not: ${lineError.message}`);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${number}: raised against ${note.dn_number}`, result: "Allowed" });
  refresh(ret!.id, note.id);
  back(`/app/returns/${ret!.id}`, `${number} raised with ${take.length} line${take.length === 1 ? "" : "s"}. The warehouse receives it next.`);
}

/** The warehouse's count. Someone other than whoever raised it; every line counted; only Good stock back on the shelf. */
export async function receiveReturn(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/returns/${id}`;
  if (!ctx.can("returns", "edit") || !ctx.can("return_lines", "edit")) back(path, "Your role can't receive stock returns.");
  const { ret, lines } = await load(ctx, id);
  if (ret.status !== "Submitted") back(path, `${ret.number} is ${ret.status}: only a submitted return is received.`);
  if (same(ret.raised_by_email, ctx.email)) back(path, `You raised ${ret.number}, so someone else in the warehouse must receive it.`);

  const updates: { id: string; patch: Record<string, unknown> }[] = [];
  const short: string[] = [];
  let credit = 0;
  for (const l of lines) {
    const name = l.code || l.description;
    const raw = str(formData, `got_${l.id}`).replace(",", ".");
    if (!entered(raw)) back(path, `${name} has no count. Count every line, 0 if nothing came.`);
    const got = Number(raw);
    const said = Number(l.qty_returned);
    if (!Number.isFinite(got) || got < 0) back(path, `${name}: give the count, 0 or more.`);
    if (q(got) > said) back(path, `${name}: ${q(got)} counted but ${said} was returned. Raise another return for the rest.`);
    const condition = str(formData, `condition_${l.id}`);
    const disposition = str(formData, `disposition_${l.id}`);
    if (got > 0 && !CONDITIONS.includes(condition as any)) back(path, `${name}: choose its condition.`);
    if (got > 0 && !DISPOSITIONS.includes(disposition as any)) back(path, `${name}: choose where it goes.`);
    if (got > 0 && disposition === "Back to Stock" && condition !== "Good")
      back(path, `${name} is ${condition}: only Good stock goes back on the shelf. Choose Quarantine, Supplier / RMA or Scrap.`);
    const cost = l.unit_cost === null ? null : Number(l.unit_cost);
    const value = got > 0 && disposition === "Back to Stock" && cost !== null ? r2(got * cost) : 0;
    credit = r2(credit + value);
    if (q(got) < said) short.push(`${name} ${q(got)} of ${said}`);
    updates.push({ id: l.id, patch: { qty_received: q(got), condition: got > 0 ? condition : null, disposition: got > 0 ? disposition : null, credit_value: value } });
  }
  if (!updates.length) back(path, `${ret.number} has no lines.`);

  for (const u of updates) {
    const { error } = await ctx.supabase.from("stock_return_lines").update(u.patch).eq("id", u.id).eq("company_id", ctx.companyId);
    if (error) back(path, error.message);
  }
  const who = actorName(ctx);
  const { error } = await ctx.supabase
    .from("stock_returns")
    .update({
      status: "Received",
      received_by_email: ctx.email,
      received_by_name: who,
      received_at: new Date().toISOString(),
      credit_value: credit,
      log: appendNote(ret.log, `${stamp()} · ${who}: received, credit ${rand(credit)}${short.length ? `. SHORT: ${short.join("; ")}` : ""}.`),
    })
    .eq("id", id)
    .eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${ret.number}: received (credit ${rand(credit)})`, result: "Allowed" });
  refresh(id, ret.delivery_id);
  back(path, `${ret.number} received. Credit ${rand(credit)}${short.length ? `. Short: ${short.join("; ")}` : ""}.`);
}

/** Closed once booked into the stock system; its reference is required. */
export async function closeReturn(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/returns/${id}`;
  if (!ctx.can("returns", "edit")) back(path, "Your role can't close stock returns.");
  const { ret } = await load(ctx, id);
  if (ret.status !== "Received") back(path, `${ret.number} is ${ret.status}: a return is closed once it is received.`);
  const ref = str(formData, "stock_ref").slice(0, 60);
  if (ref.length < 2) back(path, "Give the reference the return was booked into the stock system under.");
  const who = actorName(ctx);
  const { error } = await ctx.supabase
    .from("stock_returns")
    .update({ status: "Closed", stock_ref: ref, closed_by: who, closed_at: new Date().toISOString(), log: appendNote(ret.log, `${stamp()} · ${who}: closed, booked under ${ref}.`) })
    .eq("id", id)
    .eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${ret.number}: closed (${ref})`, result: "Allowed" });
  refresh(id, ret.delivery_id);
  back(path, `${ret.number} closed.`);
}

/** Cancelled while Submitted, by whoever raised it or an Admin, with a reason. Never deleted. */
export async function cancelReturn(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/returns/${id}`;
  const { ret } = await load(ctx, id);
  if (ret.status !== "Submitted") back(path, `${ret.number} is ${ret.status}: only a return not yet received is cancelled.`);
  if (!same(ret.raised_by_email, ctx.email) && !ctx.canManageUsers) back(path, `Only whoever raised ${ret.number}, or an Admin, can cancel it.`);
  const why = str(formData, "reason").slice(0, 300);
  if (why.length < 3) back(path, "Say why the return is cancelled.");
  const who = actorName(ctx);
  const { error } = await ctx.supabase
    .from("stock_returns")
    .update({ status: "Cancelled", cancel_reason: why, log: appendNote(ret.log, `${stamp()} · ${who}: CANCELLED. ${why}`) })
    .eq("id", id)
    .eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${ret.number}: cancelled`, result: "Allowed", reason: why });
  refresh(id, ret.delivery_id);
  back(path, `${ret.number} cancelled.`);
}
