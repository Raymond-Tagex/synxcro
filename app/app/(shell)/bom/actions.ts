"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getContext, type Context } from "@/lib/company";
import { nextNumber } from "@/lib/numbers";
import { audit } from "@/lib/tagex/session";
import { actorName, appendNote, stamp } from "@/lib/warehouse/slips";
import { BOM_CATEGORIES, BOM_OPEN, COUNTED_REQUEST, SERVICE_CATEGORIES, guessCategory, toOrder } from "@/lib/warehouse/bom";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}`);
const isCategory = (c: string) => (BOM_CATEGORIES as readonly string[]).includes(c);
const numOrNull = (raw: string) => {
  const t = raw.replace(/\s/g, "").replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

async function loadBom(ctx: Context, id: string) {
  const { data: bom } = await ctx.supabase.from("boms").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!bom) notFound();
  const { data: lines } = await ctx.supabase.from("bom_lines").select("*").eq("bom_id", id).order("line_no");
  return { bom: bom as any, lines: (lines ?? []) as any[] };
}

function mustBeOpen(bom: any, path: string) {
  if (!BOM_OPEN.includes(bom.status)) back(path, `${bom.number} is ${bom.status}: its lines and quotes can't be changed.`);
}

function refresh(id?: string) {
  revalidatePath("/app/bom");
  if (id) revalidatePath(`/app/bom/${id}`);
}

// ── Building ───────────────────────────────────────────────────────────────

/** A BOM from one stock request the warehouse has counted, with no other BOM standing. */
export async function buildBom(formData: FormData) {
  const ctx = await getContext();
  const requestId = str(formData, "request_id");
  const from = str(formData, "from") === "request" ? `/app/requests/${requestId}` : "/app/bom";
  if (!ctx.can("boms", "create") || !ctx.can("bom_lines", "create")) back(from, "Your role can't build BOMs.");
  const { data: req } = await ctx.supabase.from("stock_requests").select("*").eq("id", requestId).eq("company_id", ctx.companyId).maybeSingle();
  if (!req) back(from, "That stock request was not found.");
  const r = req as any;
  if (!COUNTED_REQUEST.includes(r.status))
    back(from, `${r.number} is ${r.status}. A BOM is built once the warehouse has counted it (Checked), so there are counts to deduct.`);
  const { data: standing } = await ctx.supabase.from("boms").select("id, number").eq("request_id", requestId).neq("status", "Cancelled").maybeSingle();
  if (standing) back(`/app/bom/${(standing as any).id}`, `${r.number} already has ${(standing as any).number}.`);

  const { data: reqLines } = await ctx.supabase
    .from("stock_request_lines")
    .select("id, line_no, stock_item_id, code, description, unit, qty_required, qty_found, not_required, removed")
    .eq("request_id", requestId)
    .eq("removed", false)
    .order("line_no");
  const lines = ((reqLines ?? []) as any[]).filter((l) => !l.not_required);
  if (!lines.length) back(from, `${r.number} has no lines to put on a BOM.`);
  const itemIds = lines.map((l) => l.stock_item_id).filter(Boolean);
  const { data: items } = itemIds.length
    ? await ctx.supabase.from("stock_items").select("id, unit_cost, category").in("id", itemIds)
    : { data: [] as any[] };
  const byId = new Map<string, any>(((items ?? []) as any[]).map((i) => [i.id, i]));

  const number = await nextNumber(ctx.companyId, "BOM");
  const who = actorName(ctx);
  const { data: bom, error } = await ctx.supabase
    .from("boms")
    .insert({
      company_id: ctx.companyId,
      number,
      status: "Draft",
      request_id: r.id,
      request_number: r.number,
      job_id: r.job_id,
      site_name: r.request_site,
      created_by_email: ctx.email,
      created_by_name: who,
      log: `${stamp()} · ${who}: built from ${r.number}, ${lines.length} line${lines.length === 1 ? "" : "s"}.`,
    })
    .select("id")
    .single();
  if (error || !bom) back(from, error?.message.includes("boms_one_per_request") ? `${r.number} already has a BOM.` : error?.message ?? "Could not build the BOM.");

  const { error: lineError } = await ctx.supabase.from("bom_lines").insert(
    lines.map((l, i) => {
      const item = l.stock_item_id ? byId.get(l.stock_item_id) : null;
      const category = guessCategory(item?.category);
      return {
        company_id: ctx.companyId,
        bom_id: bom!.id,
        line_no: i + 1,
        request_line_id: l.id,
        stock_item_id: l.stock_item_id,
        code: l.code,
        description: l.description,
        unit: l.unit,
        category,
        line_type: category && SERVICE_CATEGORIES.includes(category) ? "Service" : "Stock",
        qty_required: Number(l.qty_required),
        qty_warehouse: l.qty_found === null ? null : Number(l.qty_found),
        warehouse_unit_cost: item?.unit_cost === null || item?.unit_cost === undefined ? null : Number(item.unit_cost),
        needed_by: r.required_by ?? null,
      };
    }),
  );
  if (lineError) back(`/app/bom/${bom!.id}`, `The BOM was made but its lines were not: ${lineError.message}`);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${number}: built from ${r.number}`, result: "Allowed" });
  refresh(bom!.id);
  revalidatePath(`/app/requests/${r.id}`);
  back(`/app/bom/${bom!.id}`, `${number} built from ${r.number}. Check each line's category, then send it out for quotes.`);
}

/** Header: title, notes and the VAT rate. */
export async function saveBomHeader(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/bom/${id}`;
  if (!ctx.can("boms", "edit")) back(path, "Your role can't edit BOMs.");
  const { bom } = await loadBom(ctx, id);
  mustBeOpen(bom, path);
  const vatPct = numOrNull(str(formData, "vat_pct"));
  if (vatPct === null || Number.isNaN(vatPct) || vatPct < 0 || vatPct >= 100) back(path, "VAT is a percentage from 0 to 99.");
  const { error } = await ctx.supabase
    .from("boms")
    .update({ title: str(formData, "title") || null, notes: str(formData, "notes") || null, vat_rate: Math.round(vatPct! * 100) / 10000 })
    .eq("id", id)
    .eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  refresh(id);
  back(path, "Saved.");
}

/**
 * Lines: category and note on every line; quantity, description and unit on a line added by hand (a line from the
 * request keeps the request's quantity and the warehouse's count); and the chosen quote line on each line to buy.
 */
export async function saveBomLines(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/bom/${id}`;
  if (!ctx.can("bom_lines", "edit")) back(path, "Your role can't edit BOM lines.");
  const { bom, lines } = await loadBom(ctx, id);
  mustBeOpen(bom, path);

  // The quote lines that may be chosen: on this BOM's lines, from a quote that still stands.
  const { data: qls } = await ctx.supabase
    .from("quote_lines")
    .select("id, bom_line_id, supplier_quotes!inner(id, status, bom_id)")
    .in("bom_line_id", lines.map((l) => l.id));
  const valid = new Map<string, string>(); // quote line id -> bom line id
  for (const ql of (qls ?? []) as any[]) {
    const qt = Array.isArray(ql.supplier_quotes) ? ql.supplier_quotes[0] : ql.supplier_quotes;
    if (qt && qt.status === "Received" && qt.bom_id === id) valid.set(ql.id, ql.bom_line_id);
  }

  let changed = 0;
  for (const l of lines) {
    const patch: Record<string, unknown> = {};
    const cat = str(formData, `category_${l.id}`);
    if (formData.has(`category_${l.id}`)) {
      const next = cat === "" ? null : cat;
      if (next !== null && !isCategory(next)) back(path, `Line ${l.line_no}: choose a category from the list.`);
      if (next !== l.category) {
        patch.category = next;
        patch.line_type = next && SERVICE_CATEGORIES.includes(next) ? "Service" : l.request_line_id || l.stock_item_id ? "Stock" : l.line_type;
      }
    }
    if (formData.has(`needed_${l.id}`)) {
      const d = str(formData, `needed_${l.id}`);
      if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) back(path, `Line ${l.line_no}: give the date it is needed as a date.`);
      if ((d || null) !== (l.needed_by ?? null)) patch.needed_by = d || null;
    }
    if (formData.has(`note_${l.id}`)) {
      const note = str(formData, `note_${l.id}`) || null;
      if (note !== (l.note ?? null)) patch.note = note;
    }
    if (!l.request_line_id) {
      if (formData.has(`qty_${l.id}`)) {
        const qty = numOrNull(str(formData, `qty_${l.id}`));
        if (qty === null || Number.isNaN(qty) || qty < 0) back(path, `Line ${l.line_no}: give a quantity of 0 or more.`);
        if (qty !== Number(l.qty_required)) patch.qty_required = qty;
      }
      if (formData.has(`desc_${l.id}`)) {
        const d = str(formData, `desc_${l.id}`);
        if (!d) back(path, `Line ${l.line_no}: a description is required.`);
        if (d !== l.description) patch.description = d;
      }
      if (formData.has(`unit_${l.id}`)) {
        const u = str(formData, `unit_${l.id}`) || null;
        if (u !== (l.unit ?? null)) patch.unit = u;
      }
    }
    if (formData.has(`choice_${l.id}`)) {
      const choice = str(formData, `choice_${l.id}`) || null;
      if (choice && valid.get(choice) !== l.id) back(path, `Line ${l.line_no}: that price is not a quote for this line. Reload the BOM and try again.`);
      if (choice !== (l.chosen_quote_line_id ?? null)) {
        patch.chosen_quote_line_id = choice;
        patch.choice_manual = true; // chosen by hand: a later quote does not move it
      }
    }
    if (Object.keys(patch).length) {
      const { error } = await ctx.supabase.from("bom_lines").update(patch).eq("id", l.id).eq("company_id", ctx.companyId);
      if (error) back(path, `Line ${l.line_no}: ${error.message}`);
      changed++;
    }
  }
  refresh(id);
  back(path, changed ? `${changed} line${changed === 1 ? "" : "s"} saved.` : "Nothing had changed.");
}

/** A line not on the request: a service (labour, travel...) or stock asked for later. All of it is bought. */
export async function addBomLine(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/bom/${id}`;
  if (!ctx.can("bom_lines", "create")) back(path, "Your role can't add BOM lines.");
  const { bom, lines } = await loadBom(ctx, id);
  mustBeOpen(bom, path);
  const category = str(formData, "category");
  if (category && !isCategory(category)) back(path, "Choose a category from the list.");
  const qty = numOrNull(str(formData, "qty"));
  if (qty === null || Number.isNaN(qty) || qty <= 0) back(path, "Give a quantity above 0.");
  const code = str(formData, "code");
  let item: any = null;
  if (code) {
    item = (await ctx.supabase.from("stock_items").select("id, code, name, unit, unit_cost").eq("company_id", ctx.companyId).ilike("code", code.replace(/[%_]/g, "")).limit(1).maybeSingle()).data;
  }
  const description = str(formData, "description") || item?.name || "";
  if (!description) back(path, "Describe the line, or give a stock code from the stock list.");
  const service = !!category && SERVICE_CATEGORIES.includes(category);
  const { error } = await ctx.supabase.from("bom_lines").insert({
    company_id: ctx.companyId,
    bom_id: id,
    line_no: Math.max(0, ...lines.map((l) => l.line_no)) + 1,
    stock_item_id: service ? null : item?.id ?? null,
    code: service ? null : item?.code ?? (code || null),
    description,
    unit: str(formData, "unit") || item?.unit || null,
    category: category || null,
    line_type: service ? "Service" : "Stock",
    qty_required: qty,
    qty_warehouse: null,
    warehouse_unit_cost: service || !item || item.unit_cost === null ? null : Number(item.unit_cost),
    needed_by: /^\d{4}-\d{2}-\d{2}$/.test(str(formData, "needed_by")) ? str(formData, "needed_by") : lines.find((x) => x.needed_by)?.needed_by ?? null,
  });
  if (error) back(path, error.message);
  const who = actorName(ctx);
  await ctx.supabase.from("boms").update({ log: appendNote(bom.log, `${stamp()} · ${who}: added line "${description}" × ${qty}.`) }).eq("id", id).eq("company_id", ctx.companyId);
  refresh(id);
  back(path, "Line added.");
}

const STEP_DONE: Record<string, (n: string) => string> = {
  signoff: (n) => `Quantities on ${n} signed off. It is open for quotes: add each supplier's quote below.`,
  back_to_draft: (n) => `${n} is back in Draft. Its quantities are signed off again before quotes.`,
  submit: (n) => `${n} is submitted for approval. Someone other than you approves or rejects it.`,
  approve: (n) => `${n} is approved.`,
  reject: (n) => `${n} is rejected and back in Quoting.`,
};

/**
 * Sign-off and approval (phase 2): Draft -> Quoting (Management signs off the quantities), Quoting -> Draft,
 * Quoting -> Awaiting Approval (submit), and approve or reject by someone who did not submit it.
 * Every step is the database's own (public.bom_step): it checks the rules and stamps who and when from the
 * signed-in user, so none of it can be set from the browser.
 */
export async function bomStep(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/bom/${id}`;
  const action = str(formData, "action");
  if (!STEP_DONE[action]) back(path, "Unknown step.");
  const { bom } = await loadBom(ctx, id);
  const { error } = await ctx.supabase.rpc("bom_step", { p_bom: id, p_action: action, p_reason: str(formData, "reason") || null });
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${bom.number}: ${action.replace(/_/g, " ")}`, result: "Allowed", reason: str(formData, "reason") || undefined });
  refresh(id);
  back(path, STEP_DONE[action](bom.number));
}

/** Cancelled with a reason, while open. Never deleted; the request may then have a new BOM. */
export async function cancelBom(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/bom/${id}`;
  if (!ctx.can("boms", "edit")) back(path, "Your role can't cancel BOMs.");
  const { bom } = await loadBom(ctx, id);
  mustBeOpen(bom, path);
  const why = str(formData, "reason");
  if (why.length < 6) back(path, "Say why the BOM is cancelled.");
  const who = actorName(ctx);
  const { error } = await ctx.supabase
    .from("boms")
    .update({ status: "Cancelled", cancel_reason: why, log: appendNote(bom.log, `${stamp()} · ${who}: CANCELLED. ${why}`) })
    .eq("id", id)
    .eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${bom.number}: cancelled`, result: "Allowed", reason: why });
  refresh(id);
  back(path, `${bom.number} cancelled.`);
}

// ── Quotes ─────────────────────────────────────────────────────────────────

/** Prices typed on a quote form, per BOM line: price_<line> (ex VAT, per unit) and lead_<line> (days). */
function pricesFrom(formData: FormData, lines: any[], path: string) {
  const out: { bom_line_id: string; unit_price: number; lead_time_days: number | null; note: string | null }[] = [];
  for (const l of lines) {
    const price = numOrNull(str(formData, `price_${l.id}`).replace(/^r/i, ""));
    if (price === null) continue;
    if (Number.isNaN(price) || price < 0) back(path, `Line ${l.line_no}: a price is rand per unit, 0 or more, ex VAT.`);
    const lead = numOrNull(str(formData, `lead_${l.id}`));
    if (lead !== null && (Number.isNaN(lead) || lead < 0)) back(path, `Line ${l.line_no}: lead time is a number of days.`);
    out.push({ bom_line_id: l.id, unit_price: Math.round(price * 100) / 100, lead_time_days: lead === null ? null : Math.round(lead), note: str(formData, `qnote_${l.id}`) || null });
  }
  return out;
}

/** A supplier's quote on a BOM: one standing per supplier, prices per unit ex VAT. */
export async function addQuote(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/bom/${id}`;
  if (!ctx.can("quotes", "create") || !ctx.can("quote_lines", "create")) back(path, "Your role can't add supplier quotes.");
  const { bom, lines } = await loadBom(ctx, id);
  mustBeOpen(bom, path);
  const supplierId = str(formData, "supplier_id");
  const { data: supplier } = await ctx.supabase.from("suppliers").select("id, name, active").eq("id", supplierId).eq("company_id", ctx.companyId).maybeSingle();
  if (!supplier) back(path, "Choose the supplier.");
  if (!(supplier as any).active) back(path, `${(supplier as any).name} is retired. Make it active again on the Suppliers page first.`);
  const prices = pricesFrom(formData, lines, path);
  if (!prices.length) back(path, "Enter a price on at least one line.");

  const { data: quote, error } = await ctx.supabase
    .from("supplier_quotes")
    .insert({
      company_id: ctx.companyId,
      bom_id: id,
      supplier_id: supplierId,
      supplier_name: (supplier as any).name,
      quote_ref: str(formData, "quote_ref") || null,
      quote_date: str(formData, "quote_date") || null,
      valid_until: str(formData, "valid_until") || null,
      notes: str(formData, "notes") || null,
      created_by_email: ctx.email,
    })
    .select("id")
    .single();
  if (error || !quote)
    back(path, error?.message.includes("supplier_quotes_one_per_supplier") ? `${(supplier as any).name} already has a quote on ${bom.number}. Edit that one instead.` : error?.message ?? "Could not save the quote.");
  const { error: lineError } = await ctx.supabase.from("quote_lines").insert(prices.map((p) => ({ ...p, company_id: ctx.companyId, quote_id: quote!.id })));
  if (lineError) back(path, `The quote was saved but its prices were not: ${lineError.message}`);
  const who = actorName(ctx);
  await ctx.supabase.from("boms").update({ log: appendNote(bom.log, `${stamp()} · ${who}: quote from ${(supplier as any).name}, ${prices.length} line${prices.length === 1 ? "" : "s"} priced.`) }).eq("id", id).eq("company_id", ctx.companyId);
  const auto = await cheapestByDefault(ctx, id);
  refresh(id);
  back(path, `Quote from ${(supplier as any).name} saved with ${prices.length} price${prices.length === 1 ? "" : "s"}.${cheapestNote(auto)}`);
}

/** Correct a quote's details and prices. A price left blank on a line already priced is kept (nothing is deleted). */
export async function updateQuote(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const quoteId = str(formData, "quote_id");
  const path = `/app/bom/${id}`;
  if (!ctx.can("quotes", "edit") || !ctx.can("quote_lines", "edit")) back(path, "Your role can't change supplier quotes.");
  const { bom, lines } = await loadBom(ctx, id);
  mustBeOpen(bom, path);
  const { data: quote } = await ctx.supabase.from("supplier_quotes").select("*").eq("id", quoteId).eq("bom_id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!quote) back(path, "That quote was not found.");
  if ((quote as any).status !== "Received") back(path, "A withdrawn quote can't be changed.");
  const prices = pricesFrom(formData, lines, path);
  const { data: existing } = await ctx.supabase.from("quote_lines").select("id, bom_line_id").eq("quote_id", quoteId);
  const have = new Map<string, string>(((existing ?? []) as any[]).map((q) => [q.bom_line_id, q.id]));
  for (const p of prices) {
    const qlId = have.get(p.bom_line_id);
    const { error } = qlId
      ? await ctx.supabase.from("quote_lines").update({ unit_price: p.unit_price, lead_time_days: p.lead_time_days, note: p.note }).eq("id", qlId).eq("company_id", ctx.companyId)
      : await ctx.supabase.from("quote_lines").insert({ ...p, company_id: ctx.companyId, quote_id: quoteId });
    if (error) back(path, error.message);
  }
  const { error } = await ctx.supabase
    .from("supplier_quotes")
    .update({ quote_ref: str(formData, "quote_ref") || null, quote_date: str(formData, "quote_date") || null, valid_until: str(formData, "valid_until") || null, notes: str(formData, "notes") || null })
    .eq("id", quoteId)
    .eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  const auto = await cheapestByDefault(ctx, id);
  refresh(id);
  back(path, `Quote from ${(quote as any).supplier_name} saved.${cheapestNote(auto)}`);
}

/** Withdrawn with a reason: its prices stop counting, and any line bought at one of them has no choice again. */
export async function withdrawQuote(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const quoteId = str(formData, "quote_id");
  const path = `/app/bom/${id}`;
  if (!ctx.can("quotes", "edit")) back(path, "Your role can't withdraw supplier quotes.");
  const { bom, lines } = await loadBom(ctx, id);
  mustBeOpen(bom, path);
  const why = str(formData, "reason");
  if (why.length < 3) back(path, "Say why the quote is withdrawn.");
  const { data: quote } = await ctx.supabase.from("supplier_quotes").select("id, supplier_name, status").eq("id", quoteId).eq("bom_id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!quote || (quote as any).status !== "Received") back(path, "That quote is not standing.");
  const { data: qls } = await ctx.supabase.from("quote_lines").select("id").eq("quote_id", quoteId);
  const ids = new Set(((qls ?? []) as any[]).map((q) => q.id));
  const unchosen = lines.filter((l) => l.chosen_quote_line_id && ids.has(l.chosen_quote_line_id));
  // Lines bought at its prices lose their choice and fall back to the cheapest of the quotes still standing.
  for (const l of unchosen) await ctx.supabase.from("bom_lines").update({ chosen_quote_line_id: null, choice_manual: false }).eq("id", l.id).eq("company_id", ctx.companyId);
  const { error } = await ctx.supabase.from("supplier_quotes").update({ status: "Withdrawn", withdrawn_reason: why }).eq("id", quoteId).eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  const who = actorName(ctx);
  await ctx.supabase.from("boms").update({ log: appendNote(bom.log, `${stamp()} · ${who}: quote from ${(quote as any).supplier_name} withdrawn (${why}).`) }).eq("id", id).eq("company_id", ctx.companyId);
  const auto = await cheapestByDefault(ctx, id);
  refresh(id);
  back(path, `Quote from ${(quote as any).supplier_name} withdrawn.${cheapestNote(auto)}`);
}

/**
 * The cheapest standing price for every line to buy (the shorter lead time on a tie).
 * everyLine = false (after a quote is saved or withdrawn): only lines NOT chosen by hand, so a hand-picked supplier stays.
 * everyLine = true ("Choose the lowest price on every line"): every line, and none counts as hand-picked any more.
 * Returns how many lines changed.
 */
async function autoChoose(ctx: Context, bomId: string, everyLine: boolean) {
  const { data: lineRows } = await ctx.supabase.from("bom_lines").select("*").eq("bom_id", bomId);
  const lines = (lineRows ?? []) as any[];
  if (!lines.length) return 0;
  const { data: qls } = await ctx.supabase
    .from("quote_lines")
    .select("id, bom_line_id, unit_price, lead_time_days, supplier_quotes!inner(status, bom_id)")
    .in("bom_line_id", lines.map((l) => l.id));
  const best = new Map<string, any>();
  for (const ql of (qls ?? []) as any[]) {
    const qt = Array.isArray(ql.supplier_quotes) ? ql.supplier_quotes[0] : ql.supplier_quotes;
    if (!qt || qt.status !== "Received" || qt.bom_id !== bomId) continue;
    const cur = best.get(ql.bom_line_id);
    const better = !cur || Number(ql.unit_price) < Number(cur.unit_price) || (Number(ql.unit_price) === Number(cur.unit_price) && (ql.lead_time_days ?? 9999) < (cur.lead_time_days ?? 9999));
    if (better) best.set(ql.bom_line_id, ql);
  }
  let n = 0;
  for (const l of lines) {
    if (toOrder(l) <= 0) continue;
    if (!everyLine && l.choice_manual) continue;
    const b = best.get(l.id);
    const patch: Record<string, unknown> = {};
    if (b && b.id !== l.chosen_quote_line_id) patch.chosen_quote_line_id = b.id;
    if (everyLine && l.choice_manual) patch.choice_manual = false;
    if (!Object.keys(patch).length) continue;
    const { error } = await ctx.supabase.from("bom_lines").update(patch).eq("id", l.id).eq("company_id", ctx.companyId);
    if (error) throw new Error(`Line ${l.line_no}: ${error.message}`);
    if (patch.chosen_quote_line_id) n++;
  }
  return n;
}

/** Every line to buy takes its lowest standing price, hand-picked ones included. */
export async function chooseLowest(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/bom/${id}`;
  if (!ctx.can("bom_lines", "edit")) back(path, "Your role can't edit BOM lines.");
  const { bom } = await loadBom(ctx, id);
  mustBeOpen(bom, path);
  let n = 0;
  try {
    n = await autoChoose(ctx, id, true);
  } catch (e: any) {
    back(path, e.message);
  }
  refresh(id);
  back(path, n ? `Lowest price chosen on ${n} line${n === 1 ? "" : "s"}.` : "Every line to buy already has its lowest price, or has no price yet.");
}

/** After a quote changes: the lines not chosen by hand move to their cheapest price. Never stops the quote being saved. */
async function cheapestByDefault(ctx: Context, bomId: string) {
  try {
    return await autoChoose(ctx, bomId, false);
  } catch {
    return 0;
  }
}
const cheapestNote = (n: number) => (n ? ` The cheapest price was chosen on ${n} line${n === 1 ? "" : "s"} not picked by hand.` : "");

// ── Ordering and receiving (phase 3) ──────────────────────────────────────
// Each is the database's own step (bom_order, bom_unorder, bom_receive): it checks who may and stamps who and when.

/** Every line bought from this supplier's quote, not yet ordered, is marked ordered for its quantity to buy. */
export async function orderFromSupplier(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/bom/${id}`;
  const { bom } = await loadBom(ctx, id);
  const { data, error } = await ctx.supabase.rpc("bom_order", { p_bom: id, p_quote: str(formData, "quote_id") });
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${bom.number}: ${data} line(s) marked ordered (${str(formData, "po")})`, result: "Allowed" });
  refresh(id);
  back(path, `${str(formData, "po")}: ${data} line${data === 1 ? "" : "s"} marked ordered.`);
}

/** Take a line's order back, with a reason, while nothing has arrived against it. */
export async function unorderLine(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/bom/${id}`;
  const { bom } = await loadBom(ctx, id);
  const why = str(formData, "reason");
  const { error } = await ctx.supabase.rpc("bom_unorder", { p_line: str(formData, "line_id"), p_reason: why });
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${bom.number}: order undone on line ${str(formData, "line_no")}`, result: "Allowed", reason: why });
  refresh(id);
  back(path, `Order on line ${str(formData, "line_no")} undone.`);
}

/** A delivery against an ordered line. The key (made when the form was drawn) makes a double submit count once. */
export async function receiveLine(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/bom/${id}`;
  const qty = numOrNull(str(formData, "qty"));
  if (qty === null || Number.isNaN(qty)) back(path, `Line ${str(formData, "line_no")}: say how many arrived, as a number.`);
  const { data, error } = await ctx.supabase.rpc("bom_receive", {
    p_line: str(formData, "line_id"),
    p_key: str(formData, "key"),
    p_qty: qty,
    p_issue: str(formData, "issue") || null,
    p_note: str(formData, "note") || null,
  });
  if (error) back(path, `Line ${str(formData, "line_no")}: ${error.message}`);
  refresh(id);
  back(path, `Line ${str(formData, "line_no")}: ${Number(data).toLocaleString("en-ZA", { maximumFractionDigits: 3 })} received so far.`);
}

