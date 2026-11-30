"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { accessFor, loadPerson, syncPerson } from "@/lib/directory";
import { startSession } from "@/lib/session-start";
import { dummyVerify, findUserByEmail, iamConfigured, resolveAccess, verifyPassword, verifyTotp } from "@/lib/tagex/iam";
import { audit, syncMembership } from "@/lib/tagex/session";

const GENERIC = "Invalid email or password.";
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

function msg(text: string, extra = "") {
  return `/login?message=${encodeURIComponent(text)}${extra}`;
}
const mfaUrl = (email: string, text?: string) =>
  `/login?mfa=1&email=${encodeURIComponent(email)}${text ? `&message=${encodeURIComponent(text)}` : ""}`;

/** The company that owns this email's domain, and how it signs in. */
async function companyForEmail(email: string): Promise<{ companyId: string; provider: string } | null> {
  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain) return null;
  try {
    const admin = createAdminClient();
    // Anyone an Admin has added to a SYNxCRO directory signs in there, whatever their email domain (e.g. gmail.com).
    const { data: person } = await admin.from("people").select("company_id").eq("email", email.toLowerCase()).limit(1).maybeSingle();
    if (person) return { companyId: (person as any).company_id, provider: "directory" };
    const { data } = await admin.from("company_domains").select("company_id, companies(identity_provider)").eq("domain", domain).maybeSingle();
    const raw = (data as any)?.companies;
    const company = Array.isArray(raw) ? raw[0] : raw;
    if (!data || !company || company.identity_provider === "synxcro") return null;
    return { companyId: (data as any).company_id, provider: company.identity_provider };
  } catch {
    return null;
  }
}

async function failure(email: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("login_failures").select("attempts").eq("email", email).maybeSingle();
  const attempts = (data?.attempts ?? 0) + 1;
  await admin.from("login_failures").upsert({
    email,
    attempts,
    locked_until: attempts >= MAX_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null,
    updated_at: new Date().toISOString(),
  });
}

async function lockedMinutes(email: string) {
  const { data } = await createAdminClient().from("login_failures").select("locked_until").eq("email", email).maybeSingle();
  const until = data?.locked_until ? new Date(data.locked_until).getTime() : 0;
  return until > Date.now() ? Math.ceil((until - Date.now()) / 60000) : 0;
}

/** Sign in against SYNxCRO's own directory (people imported from Tagex, then managed by the Admin). */
async function signInWithDirectory(email: string, password: string, code: string, companyId: string, ip: string | null) {
  const mins = await lockedMinutes(email);
  if (mins) redirect(msg(`Too many failed attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`));

  const admin = createAdminClient();
  const { data: person } = await admin.from("people").select("*").eq("company_id", companyId).eq("email", email).maybeSingle();
  const { data: cred } = person
    ? await admin.from("credentials").select("password_hash, mfa_secret").eq("person_id", person.id).maybeSingle()
    : { data: null as any };

  if (!person || !cred?.password_hash) {
    await dummyVerify(password);
    await failure(email);
    await audit({ email, companyId, action: "Login", result: "Denied", reason: person ? "no_password" : "no_such_user", ip });
    redirect(msg(person?.status === "Invited" ? "Your account isn't set up yet. Ask your administrator for a temporary password." : GENERIC));
  }

  if (!(await verifyPassword(password, cred.password_hash))) {
    await failure(email);
    await audit({ email, companyId, action: "Login", result: "Denied", reason: "bad_password", ip });
    redirect(msg(GENERIC));
  }

  if (person.status !== "Active") {
    await audit({ email, companyId, action: "Login", result: "Denied", reason: "not_active", ip });
    redirect(msg("This account is disabled. Contact your administrator."));
  }

  const loaded = await loadPerson(person.id);
  if (!loaded || !accessFor(person, loaded.levels)) {
    await audit({ email, companyId, action: "Login", result: "Denied", reason: "no_role", ip });
    redirect(msg("This account has no access level assigned. Contact your administrator."));
  }

  if (person.mfa_enabled && cred.mfa_secret) {
    if (!code) redirect(mfaUrl(email));
    if (!verifyTotp(String(cred.mfa_secret), code)) {
      await failure(email);
      await audit({ email, companyId, action: "Login", result: "Denied", reason: "bad_mfa", ip });
      redirect(mfaUrl(email, "That authentication code is not valid."));
    }
  }

  const started = await startSession(email, person.full_name);
  if (!started.userId) redirect(msg(started.error ?? "Could not sign you in."));

  await admin.from("people").update({ auth_user_id: started.userId, last_login_at: new Date().toISOString() }).eq("id", person.id);
  await syncPerson(person.id);
  await admin.from("login_failures").delete().eq("email", email);
  await audit({ email, companyId, action: "Login", result: "Allowed", ip });
  redirect(person.must_change_password ? "/app/account?required=1" : "/app");
}

/** Before the import: sign in against the Tagex Identity base directly (read-only). */
async function signInWithTagex(email: string, password: string, code: string, companyId: string, ip: string | null) {
  if (!iamConfigured()) redirect(msg("Tagex sign-in isn't switched on yet. Ask your administrator."));

  const mins = await lockedMinutes(email);
  if (mins) redirect(msg(`Too many failed attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`));

  const user = await findUserByEmail(email);
  if (!user) {
    await dummyVerify(password);
    await failure(email);
    await audit({ email, companyId, action: "Tagex login", result: "Denied", reason: "no_such_user", ip });
    redirect(msg(GENERIC));
  }
  const f = user.fields;

  const tagexLock = f["Locked Until"] ? new Date(f["Locked Until"]).getTime() : 0;
  if (tagexLock > Date.now()) redirect(msg("This account is locked in the Tagex apps. Try again later."));

  if (!(await verifyPassword(password, f["Password Hash"]))) {
    await failure(email);
    await audit({ email, companyId, action: "Tagex login", result: "Denied", reason: "bad_password", ip });
    redirect(msg(GENERIC));
  }
  if (f.Status !== "Active") {
    redirect(msg(f.Status === "Invited" ? "Finish setting up your Tagex account using your invitation link first." : "This account is not active. Contact an administrator."));
  }
  if (f["Must Change Password"] === true) redirect(msg("Please sign in to a Tagex app and choose a new password first, then come back here."));

  const access = await resolveAccess(user);
  if (!access) redirect(msg("This account has no access level assigned. Contact an administrator."));

  if (f["MFA Enabled"] === true && f["MFA Secret"]) {
    if (!code) redirect(mfaUrl(email));
    if (!verifyTotp(String(f["MFA Secret"]), code)) {
      await failure(email);
      redirect(mfaUrl(email, "That authentication code is not valid."));
    }
  }

  const started = await startSession(email, f["Full Name"] || null);
  if (!started.userId) redirect(msg(started.error ?? "Could not sign you in."));
  await syncMembership(started.userId, companyId, user, access);
  await createAdminClient().from("login_failures").delete().eq("email", email);
  await audit({ email, companyId, action: "Tagex login", result: "Allowed", ip });
  redirect("/app");
}

export async function signIn(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const code = String(formData.get("code") ?? "").trim();
  if (!email || !password) redirect(msg(GENERIC));

  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  const company = await companyForEmail(email);
  if (company?.provider === "directory") await signInWithDirectory(email, password, code, company.companyId, ip);
  if (company?.provider === "tagex_iam") await signInWithTagex(email, password, code, company.companyId, ip);

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) redirect(msg(error.message));
  redirect("/app");
}

export async function signUp(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (await companyForEmail(email)) {
    redirect(msg("Your company's administrator creates your account. Sign in with the details they gave you."));
  }
  if (password.length < 8) redirect(`/login?mode=signup&message=${encodeURIComponent("Use a password of at least 8 characters.")}`);

  const h = await headers();
  const origin = process.env.NEXT_PUBLIC_SITE_URL || `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: `${origin}/auth/callback` },
  });
  if (error) redirect(`/login?mode=signup&message=${encodeURIComponent(error.message)}`);
  if (data.session) redirect("/app/onboarding");
  redirect(msg("Check your email to confirm your address, then sign in."));
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
