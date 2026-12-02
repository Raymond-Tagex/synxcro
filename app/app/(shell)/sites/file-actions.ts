"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext, type Context } from "@/lib/company";
import { DOC_KEYS } from "@/lib/om/site-info";
import { ALLOWED_TYPES, MAX_FILES_PER_UPLOAD, MAX_FILE_BYTES, PHOTO_CATEGORIES, SITE_FILES_BUCKET, typeOf } from "@/lib/om/site-files";
import { createAdminClient } from "@/lib/supabase/admin";
import { actorName } from "@/lib/warehouse/slips";

export type UploadMeta = { name: string; size: number; type: string };
export type UploadTicket = { name: string; path: string; signedUrl: string; type: string };
export type UploadFiling = { kind: "Document" | "Photo"; docKey?: string; photoCategory?: string; caption?: string };

const can = (ctx: Context) => ctx.can("site_information", "create") || ctx.can("site_information", "edit");

async function siteOf(ctx: Context, siteId: string) {
  const { data } = await ctx.supabase.from("sites").select("id").eq("id", siteId).eq("company_id", ctx.companyId).maybeSingle();
  return !!data;
}

function checkFiling(f: UploadFiling): string | null {
  if (f.kind !== "Document" && f.kind !== "Photo") return "Choose document or photo.";
  if (f.kind === "Document" && f.docKey && !(DOC_KEYS as readonly string[]).includes(f.docKey)) return "Choose which document this is.";
  if (f.kind === "Photo" && f.photoCategory && !(PHOTO_CATEGORIES as readonly string[]).includes(f.photoCategory)) return "Choose the photo's category.";
  return null;
}

/** A safe object name: letters, digits, dot, dash and underscore only, never a path. */
const safeName = (name: string) => name.normalize("NFKD").replace(/[^\w.\-]+/g, "_").replace(/^\.+/, "").slice(-120) || "file";

/**
 * Step 1 of an upload: check the person and the files, then issue a one-time signed upload URL per file
 * (company/site/uuid-name in the private bucket). The browser sends the files straight to Storage.
 */
export async function prepareSiteUpload(siteId: string, files: UploadMeta[], filing: UploadFiling): Promise<{ error?: string; tickets?: UploadTicket[] }> {
  const ctx = await getContext();
  if (!can(ctx)) return { error: "Your role can't add files to a site." };
  if (!(await siteOf(ctx, siteId))) return { error: "That site was not found." };
  const bad = checkFiling(filing);
  if (bad) return { error: bad };
  if (!Array.isArray(files) || files.length === 0) return { error: "Choose the files first." };
  if (files.length > MAX_FILES_PER_UPLOAD) return { error: `Up to ${MAX_FILES_PER_UPLOAD} files at a time.` };
  for (const f of files) {
    const type = typeOf(f.name, f.type);
    if (!ALLOWED_TYPES.includes(type)) return { error: `${f.name}: this kind of file can't be stored (photos, PDF, Word, Excel, CSV, text or zip).` };
    if (!(f.size > 0) || f.size > MAX_FILE_BYTES) return { error: `${f.name}: files must be under 25 MB.` };
  }
  const storage = createAdminClient().storage.from(SITE_FILES_BUCKET);
  const tickets: UploadTicket[] = [];
  for (const f of files) {
    const path = `${ctx.companyId}/${siteId}/${randomUUID()}-${safeName(f.name)}`;
    const { data, error } = await storage.createSignedUploadUrl(path);
    if (error || !data) return { error: `Could not prepare ${f.name}: ${error?.message ?? "no upload link"}` };
    tickets.push({ name: f.name, path, signedUrl: data.signedUrl, type: typeOf(f.name, f.type) });
  }
  return { tickets };
}

/**
 * Step 2: the browser says which uploads finished. Each must exist in Storage under this company and site; then it is
 * recorded, the document checklist marks that document Complete, and the site's history says what was added.
 */
export async function finishSiteUpload(siteId: string, done: { path: string; name: string; size: number; type: string }[], filing: UploadFiling): Promise<{ error?: string; saved?: number }> {
  const ctx = await getContext();
  if (!can(ctx)) return { error: "Your role can't add files to a site." };
  if (!(await siteOf(ctx, siteId))) return { error: "That site was not found." };
  const bad = checkFiling(filing);
  if (bad) return { error: bad };
  const prefix = `${ctx.companyId}/${siteId}/`;
  const storage = createAdminClient().storage.from(SITE_FILES_BUCKET);
  // Each file must really be in storage, in this company's and this site's folder.
  const there = new Map<string, any>();
  for (const d of done.slice(0, 30)) {
    if (typeof d.path !== "string" || !d.path.startsWith(prefix)) continue;
    const name = d.path.slice(prefix.length);
    if (!name || name.includes("/")) continue;
    const { data: hit } = await storage.list(`${ctx.companyId}/${siteId}`, { limit: 5, search: name });
    const o = (hit ?? []).find((x: any) => x.name === name);
    if (o) there.set(d.path, o);
  }
  const rows = done
    .filter((d) => there.has(d.path))
    .map((d) => {
      const o: any = there.get(d.path);
      return {
        company_id: ctx.companyId,
        site_id: siteId,
        path: d.path,
        file_name: String(d.name).slice(0, 200),
        mime_type: o?.metadata?.mimetype ?? d.type ?? null,
        size_bytes: o?.metadata?.size ?? d.size ?? null,
        kind: filing.kind,
        doc_key: filing.kind === "Document" ? filing.docKey || null : "Site Photos",
        photo_category: filing.kind === "Photo" ? filing.photoCategory || null : null,
        caption: filing.caption?.trim().slice(0, 300) || null,
        uploaded_by: actorName(ctx),
        uploaded_by_email: ctx.email,
      };
    });
  if (!rows.length) return { error: "None of the files reached storage. Try again." };
  const { error } = await ctx.supabase.from("site_files").upsert(rows, { onConflict: "path", ignoreDuplicates: true });
  if (error) return { error: error.message };

  // The checklist: a document filed under a heading makes that heading Complete.
  const key = rows[0].doc_key;
  if (key) {
    const { data: prof } = await ctx.supabase.from("site_profiles").select("documents").eq("site_id", siteId).maybeSingle();
    const docs = { ...((prof?.documents as Record<string, string>) ?? {}) };
    if (docs[key] !== "Complete") {
      docs[key] = "Complete";
      if (prof) await ctx.supabase.from("site_profiles").update({ documents: docs, updated_by: actorName(ctx), updated_at: new Date().toISOString() }).eq("site_id", siteId).eq("company_id", ctx.companyId);
      else await ctx.supabase.from("site_profiles").insert({ site_id: siteId, company_id: ctx.companyId, documents: docs, updated_by: actorName(ctx) });
    }
  }
  const what = filing.kind === "Photo" ? `${rows.length} photo${rows.length === 1 ? "" : "s"}${filing.photoCategory ? ` (${filing.photoCategory})` : ""}` : `${rows.length} document${rows.length === 1 ? "" : "s"}${key ? ` (${key})` : ""}`;
  await ctx.supabase.from("site_events").insert({ company_id: ctx.companyId, site_id: siteId, text: `Added ${what}: ${rows.map((r) => r.file_name).slice(0, 5).join(", ")}${rows.length > 5 ? "…" : ""}.`, by_name: actorName(ctx), by_email: ctx.email });
  revalidatePath(`/app/sites/${siteId}`);
  return { saved: rows.length };
}

/** A file is archived with a reason, never deleted; it stays in storage and on the record. */
export async function archiveSiteFile(formData: FormData) {
  const ctx = await getContext();
  const siteId = String(formData.get("site_id") ?? "");
  const id = String(formData.get("file_id") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  const path = `/app/sites/${siteId}`;
  const back = (t: string) => redirect(`${path}?message=${encodeURIComponent(t)}`);
  if (!ctx.can("site_information", "edit")) back("Your role can't archive files.");
  if (reason.length < 4) back("Say why the file is archived.");
  const { data: f } = await ctx.supabase.from("site_files").select("id, file_name, status").eq("id", id).eq("site_id", siteId).eq("company_id", ctx.companyId).maybeSingle();
  if (!f) back("That file was not found.");
  if (f!.status === "Archived") back("That file is already archived.");
  const { error } = await ctx.supabase.from("site_files").update({ status: "Archived", archived_reason: reason, archived_by: actorName(ctx), archived_at: new Date().toISOString() }).eq("id", id).eq("company_id", ctx.companyId);
  if (error) back(error.message);
  await ctx.supabase.from("site_events").insert({ company_id: ctx.companyId, site_id: siteId, text: `Archived ${f!.file_name}: ${reason}`, by_name: actorName(ctx), by_email: ctx.email });
  revalidatePath(path);
  back("File archived.");
}
