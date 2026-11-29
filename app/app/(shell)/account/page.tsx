import { PasswordInput } from "@/components/PasswordInput";
import { getContext } from "@/lib/company";
import { changePassword } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "My account" };

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ message?: string; required?: string }> }) {
  const { message, required } = await searchParams;
  const ctx = await getContext();
  const external = ctx.source === "tagex_iam";
  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <div className="pagehead">
        <div>
          <p className="label">My account</p>
          <h1>{required ? "Choose your own password" : "Password"}</h1>
          <p className="muted">{ctx.email} · {ctx.roleLabel}</p>
        </div>
      </div>
      {required && <p className="notice">You signed in with a temporary password. Choose your own before you carry on.</p>}
      {message && <p className="notice">{message}</p>}
      {external ? (
        <p className="notice">Your password is managed in the Tagex apps.</p>
      ) : (
        <form className="card form" action={changePassword}>
          {required && <input type="hidden" name="required" value="1" />}
          {ctx.source === "directory" && (
            <label className="field"><span>Current password</span><PasswordInput name="current" label="Current password" autoComplete="current-password" /></label>
          )}
          <label className="field"><span>New password</span><PasswordInput name="password" label="New password" autoComplete="new-password" minLength={12} /></label>
          <label className="field"><span>New password again</span><PasswordInput name="confirm" label="New password again" autoComplete="new-password" minLength={12} /></label>
          <p className="small muted">At least 12 characters, with an uppercase letter, a lowercase letter and a digit.</p>
          <div><SubmitButton className="btn primary">Change password</SubmitButton></div>
        </form>
      )}
    </div>
  );
}
