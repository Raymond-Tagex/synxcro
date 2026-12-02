"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext, type Context } from "@/lib/company";
import { DOC_KEYS, DOC_STATUSES, EQUIPMENT_STATUSES, EQUIPMENT_TYPES, PROFILE_FIELDS, readField } from "@/lib/om/site-info";
import { actorName } from "@/lib/warehouse/slips";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}`);
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

async function loadSite(ctx: Context, id: string) {
  const { data } = await ctx.supabase.from("sites").select("id, name").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!data) back("/app/sites", "That site was not found.");
  return data as { id: string; name: string };
}

async function logSite(ctx: Context, siteId: string, text: string) {
  await ctx.supabase.from("site_events").insert({ company_id: ctx.companyId, site_id: siteId, text, by_name: actorName(ctx), by_email: ctx.email });
}

/** The site's profile (one row per site): every field in PROFILE_FIELDS, plus the document checklist. */
export async function saveSiteProfile(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "site_id");
  const path = `/app/sites/${id}`;
  if (!ctx.can("site_information", "edit") && !ctx.can("site_information", "create")) back(path, "Your role can't change site information.");
  await loadSite(ctx, id);
  const { data: before } = await ctx.supabase.from("site_profiles").select("*").eq("site_id", id).maybeSingle();

  const row: Record<string, unknown> = {};
  for (const f of PROFILE_FIELDS) {
    const v = readField(f, str(formData, f.key));
    if (v === undefined) back(path, `${f.label}: that value can't be used.`);
    row[f.key] = v;
  }
  const documents: Record<string, string> = {};
  for (const k of DOC_KEYS) {
    const v = str(formData, `doc_${k}`);
    if (v && (DOC_STATUSES as readonly string[]).includes(v)) documents[k] = v;
  }
  row.documents = documents;

  const changed = PROFILE_FIELDS.filter((f) => String(before?.[f.key] ?? "") !== String(row[f.key] ?? "")).map((f) => f.label.replace(/ \(.*\)$/, ""));
  const docChanged = DOC_KEYS.filter((k) => (before?.documents?.[k] ?? "") !== (documents[k] ?? ""));
  if (before && !changed.length && !docChanged.length) back(path, "Nothing changed.");

  const { error } = before
    ? await ctx.supabase.from("site_profiles").update({ ...row, updated_by: actorName(ctx), updated_at: new Date().toISOString() }).eq("site_id", id).eq("company_id", ctx.companyId)
    : await ctx.supabase.from("site_profiles").insert({ ...row, site_id: id, company_id: ctx.companyId, updated_by: actorName(ctx) });
  if (error) back(path, error.code === "42501" ? "Your role can't change site information." : error.message);
  const what = [...changed, ...docChanged.map((k) => `${k} (${documents[k] ?? "blank"})`)];
  await logSite(ctx, id, before ? `Changed: ${what.join(", ")}.` : "Site information started.");
  revalidatePath(path);
  revalidatePath("/app/sites");
  back(path, "Site information saved.");
}

function readEquipment(formData: FormData, path: string) {
  const type = str(formData, "equipment_type");
  if (!(EQUIPMENT_TYPES as readonly string[]).includes(type)) back(path, "Choose the type of equipment.");
  const status = str(formData, "status") || "Active";
  if (!(EQUIPMENT_STATUSES as readonly string[]).includes(status)) back(path, "Choose the equipment's status.");
  const qty = Number(str(formData, "quantity") || "1");
  if (!Number.isInteger(qty) || qty < 1) back(path, "Quantity is a whole number, 1 or more.");
  const installed = str(formData, "installation_date");
  const warranty = str(formData, "warranty_expiry");
  if ((installed && !isDate(installed)) || (warranty && !isDate(warranty))) back(path, "Check the dates.");
  return {
    equipment_type: type,
    manufacturer: str(formData, "manufacturer") || null,
    model: str(formData, "model") || null,
    serial_number: str(formData, "serial_number") || null,
    quantity: qty,
    installation_date: installed || null,
    warranty_expiry: warranty || null,
    status,
    notes: str(formData, "notes") || null,
  };
}

/** A piece of equipment on the site, with its own serial number and warranty. */
export async function addEquipment(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "site_id");
  const path = `/app/sites/${id}`;
  if (!ctx.can("site_information", "create") && !ctx.can("site_information", "edit")) back(path, "Your role can't add equipment.");
  await loadSite(ctx, id);
  const e = readEquipment(formData, path);
  if (e.serial_number) {
    const { data: dup } = await ctx.supabase.from("site_equipment").select("id, site_id").eq("company_id", ctx.companyId).eq("serial_number", e.serial_number).limit(1);
    if (dup?.length && formData.get("allow_duplicate") !== "on") back(path, `Serial number ${e.serial_number} is already recorded${dup[0].site_id === id ? " on this site" : " on another site"}. Tick "record it anyway" if this is right.`);
  }
  const { error } = await ctx.supabase.from("site_equipment").insert({ ...e, company_id: ctx.companyId, site_id: id, created_by: actorName(ctx) });
  if (error) back(path, error.code === "42501" ? "Your role can't add equipment." : error.message);
  await logSite(ctx, id, `Equipment added: ${e.equipment_type}${e.manufacturer ? ` ${e.manufacturer}` : ""}${e.model ? ` ${e.model}` : ""}${e.serial_number ? `, serial ${e.serial_number}` : ""}.`);
  revalidatePath(path);
  back(path, "Equipment added.");
}

/** Change a piece of equipment. Never deleted: Removed / Replaced is a status. */
export async function saveEquipment(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "site_id");
  const eid = str(formData, "equipment_id");
  const path = `/app/sites/${id}`;
  if (!ctx.can("site_information", "edit")) back(path, "Your role can't change equipment.");
  const { data: before } = await ctx.supabase.from("site_equipment").select("*").eq("id", eid).eq("site_id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!before) back(path, "That equipment was not found.");
  const e = readEquipment(formData, path);
  const changed = Object.entries(e).filter(([k, v]) => String((before as any)[k] ?? "") !== String(v ?? "")).map(([k]) => k.replace(/_/g, " "));
  if (!changed.length) back(path, "Nothing changed.");
  const { error } = await ctx.supabase.from("site_equipment").update({ ...e, updated_at: new Date().toISOString() }).eq("id", eid).eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await logSite(ctx, id, `${e.equipment_type}${e.serial_number ? ` ${e.serial_number}` : ""}: changed ${changed.join(", ")}${before!.status !== e.status ? ` (${before!.status} → ${e.status})` : ""}.`);
  revalidatePath(path);
  back(path, "Equipment saved.");
}
