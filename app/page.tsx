import Link from "next/link";
import { redirect } from "next/navigation";
import { Wordmark } from "@/components/Wordmark";
import { isConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export default async function Home() {
  if (isConfigured) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) redirect("/app");
  }

  return (
    <main className="hero">
      <section className="left">
        <div className="brand">
          <img src="/mark.svg" alt="" width={40} height={40} />
          <Wordmark size={26} />
        </div>
        <div className="stack">
          <h1>
            Field operations
            <br />
            in sync.
          </h1>
          <p style={{ fontSize: 20, color: "#A7B0BC", maxWidth: 520 }}>
            Schedule crews, deliver stock, sign off on site and track returns. One login for the office and the field.
          </p>
        </div>
        <div className="pattern" aria-hidden="true" />
      </section>
      <section className="right on-light">
        <div className="card stack">
          <h2>Welcome to SYNxCRO</h2>
          {isConfigured ? (
            <>
              <p className="muted">Sign in to your company workspace, or create one.</p>
              <Link className="btn primary" href="/login">
                Sign in
              </Link>
              <Link className="btn ghost" href="/login?mode=signup">
                Create an account
              </Link>
            </>
          ) : (
            <>
              <p className="muted">
                SYNxCRO is deployed, but its database isn&apos;t connected yet. Add the Supabase integration to this Vercel
                project, run <code>supabase/migrations/0001_init.sql</code>, then redeploy.
              </p>
              <span className="pill pending">Setup needed</span>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
