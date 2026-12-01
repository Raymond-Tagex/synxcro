import "server-only";
import type { Context } from "@/lib/company";

export type Person = { user_id: string; name: string; email: string; role: string };

/** The company's people, for choosing technicians: read through public.company_people (members of the company only). */
export async function companyPeople(ctx: Context): Promise<Person[]> {
  const { data } = await ctx.supabase.rpc("company_people", { cid: ctx.companyId });
  return (data ?? []) as Person[];
}
