import Link from "next/link";
import { PasswordInput } from "@/components/PasswordInput";
import { Wordmark } from "@/components/Wordmark";
import { isConfigured } from "@/lib/env";
import { signIn, signUp } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";
import { CleanUrl } from "@/components/CleanUrl";

export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; message?: string; email?: string; mfa?: string }>;
}) {
  const { mode, message, email, mfa } = await searchParams;
  const signup = mode === "signup";
  const needCode = mfa === "1";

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
          <h2>{signup ? "Create an account" : needCode ? "Enter your code" : "Sign in"}</h2>
          {!isConfigured && <p className="notice error">The SYNxCRO database isn&apos;t connected yet.</p>}
          <CleanUrl keep={needCode ? ["mode", "mfa", "email"] : ["mode"]} />
          {message && <p className="notice">{message}</p>}
          {needCode && <p className="small muted">Enter your password again and the 6-digit code from your authenticator app.</p>}
          <form className="form" action={signup ? signUp : signIn}>
            <label className="field">
              <span>Email</span>
              <input name="email" type="email" autoComplete="email" required defaultValue={email ?? ""} />
            </label>
            <label className="field">
              <span>Password</span>
              <PasswordInput autoComplete={signup ? "new-password" : "current-password"} minLength={signup ? 8 : undefined} />
            </label>
            {needCode && (
              <label className="field">
                <span>Authentication code</span>
                <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required />
              </label>
            )}
            <SubmitButton className="btn primary" pendingText={signup ? "Creating account…" : "Signing in…"}>
              {signup ? "Create account" : "Sign in"}
            </SubmitButton>
          </form>
          {!signup && (
            <p className="small muted">
              Tagex staff: use your Tagex email and password. Forgotten it? Ask a SYNxCRO Admin to reset it for you.
            </p>
          )}
          <p className="small muted">
            {signup ? (
              <>
                Already have an account? <Link href="/login">Sign in</Link>
              </>
            ) : (
              <>
                New company? <Link href="/login?mode=signup">Create an account</Link>
              </>
            )}
          </p>
        </div>
      </section>
    </main>
  );
}
