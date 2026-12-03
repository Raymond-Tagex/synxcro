import { NextResponse } from "next/server";
import { getContext } from "@/lib/company";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/** Stock list lookup for the line pickers. Row-level security limits it to the caller's company and rights. */
export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 80);
  if (q.length < 2) return NextResponse.json({ items: [] });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ items: [] }, { status: 401 });
  const words = q.split(/\s+/).filter(Boolean).slice(0, 5);
  // Spares on a ticket: anyone who may add spares can search the catalogue, even without the stock list itself.
  let db: any = supabase;
  let companyId: string | null = null;
  if (new URL(req.url).searchParams.get("for") === "tickets") {
    const ctx = await getContext();
    if (!(ctx.can("tickets", "create") || ctx.can("tickets", "edit"))) return NextResponse.json({ items: [] }, { status: 403 });
    db = createAdminClient();
    companyId = ctx.companyId;
  }
  let query = db
    .from("stock_items")
    .select("id, code, name, unit, category, current_stock, bin_number, storage_location, status")
    .neq("status", "Obsolete")
    .limit(20);
  if (companyId) query = query.eq("company_id", companyId);
  for (const w of words) query = query.ilike("search", `%${w.replace(/[%_]/g, "")}%`);
  const { data } = await query.order("code");
  return NextResponse.json({ items: data ?? [] });
}
