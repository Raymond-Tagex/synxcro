import { redirect } from "next/navigation";
import { Wordmark } from "@/components/Wordmark";
import { createClient } from "@/lib/supabase/server";
import { createCompany } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "Set up your company" };

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  const { message } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { count } = await supabase.from("memberships").select("company_id", { count: "exact", head: true }).eq("user_id", user.id);
  if ((count ?? 0) > 0) redirect("/app");
  const { data: joined } = await supabase.rpc("accept_invites");
  if (typeof joined === "number" && joined > 0) redirect("/app");

  return (
    <main className="hero">
      <section className="left">
        <div className="brand">
          <img src="/mark.svg" alt="" width={40} height={40} />
          <Wordmark size={26} />
        </div>
        <h1 style={{ fontSize: 56 }}>One last step.</h1>
        <div className="pattern" aria-hidden="true" />
      </section>
      <section className="right on-light">
        <div className="card stack">
          <h2>Set up your company</h2>
          <p className="muted small">You&apos;ll be the owner. Schedule and Deliver are switched on to start with.</p>
          <p className="notice small">
            Joining your employer&apos;s SYNxCRO? Don&apos;t create a company. Ask them to invite <strong>{user.email}</strong> from their Team page, then reload this page.
          </p>
          {message && <p className="notice error">{message}</p>}
          <form className="form" action={createCompany}>
            <label className="field">
              <span>Your name</span>
              <input name="full_name" autoComplete="name" />
            </label>
            <label className="field">
              <span>Company name</span>
              <input name="company" required minLength={2} placeholder="e.g. Tagex Energy" />
            </label>
            <SubmitButton className="btn primary">
              Create workspace
            </SubmitButton>
          </form>
        </div>
      </section>
    </main>
  );
}
