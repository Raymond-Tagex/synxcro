import Link from "next/link";
import { Wordmark } from "@/components/Wordmark";
import { isConfigured } from "@/lib/env";
import { signIn, signUp } from "./actions";

export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; message?: string }>;
}) {
  const { mode, message } = await searchParams;
  const signup = mode === "signup";

  return (
    <main className="hero">
      <section className="left">
        <Link href="/" className="brand">
          <img src="/mark.svg" alt="" width={40} height={40} />
          <Wordmark size={26} />
        </Link>
        <h1 style={{ fontSize: 56 }}>{signup ? "Set up your company." : "Welcome back."}</h1>
        <div className="pattern" aria-hidden="true" />
      </section>
      <section className="right on-light">
        <div className="card stack">
          <h2>{signup ? "Create an account" : "Sign in"}</h2>
          {!isConfigured && <p className="notice error">The SYNxRO database isn&apos;t connected yet.</p>}
          {message && <p className="notice">{message}</p>}
          <form className="form" action={signup ? signUp : signIn}>
            <label className="field">
              <span>Email</span>
              <input name="email" type="email" autoComplete="email" required />
            </label>
            <label className="field">
              <span>Password</span>
              <input
                name="password"
                type="password"
                autoComplete={signup ? "new-password" : "current-password"}
                minLength={signup ? 8 : undefined}
                required
              />
            </label>
            <button className="btn primary" type="submit">
              {signup ? "Create account" : "Sign in"}
            </button>
          </form>
          <p className="small muted">
            {signup ? (
              <>
                Already have an account? <Link href="/login">Sign in</Link>
              </>
            ) : (
              <>
                New to SYNxRO? <Link href="/login?mode=signup">Create an account</Link>
              </>
            )}
          </p>
        </div>
      </section>
    </main>
  );
}
