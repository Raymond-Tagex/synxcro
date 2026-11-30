import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Stock list lookup for the line pickers. Row-level security limits it to the caller's company and rights. */
export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 80);
  if (q.length < 2) return NextResponse.json({ items: [] });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ items: [] }, { status: 401 });
  const words = q.split(/\s+/).filter(Boolean).slice(0, 5);
  let query = supabase
    .from("stock_items")
    .select("id, code, name, unit, category, current_stock, bin_number, storage_location, status")
    .neq("status", "Obsolete")
    .limit(20);
  for (const w of words) query = query.ilike("search", `%${w.replace(/[%_]/g, "")}%`);
  const { data } = await query.order("code");
  return NextResponse.json({ items: data ?? [] });
}
