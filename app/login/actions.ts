"use server";

import crypto from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { dummyVerify, findUserByEmail, iamConfigured, resolveAccess, verifyPassword, verifyTotp } from "@/lib/tagex/iam";
import { audit, syncMembership } from "@/lib/tagex/session";

const GENERIC = "Invalid email or password.";
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

function msg(text: string, extra = "") {
  return `/login?message=${encodeURIComponent(text)}${extra}`;
}

/** The company that owns this email's domain, if it signs in with the Tagex Identity base. */
async function identityCompanyFor(email: string): Promise<string | null> {
  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain) return null;
  try {
    const admin = createAdminClient();
    const { data } = await admin.from("company_domains").select("company_id, companies(identity_provider)").eq("domain", domain).maybeSingle();
    const raw = (data as any)?.companies;
    const company = Array.isArray(raw) ? raw[0] : raw;
    return company?.identity_provider === "tagex_iam" ? (data as any).company_id : null;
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
  if (tagexLock > Date.now()) {
    await audit({ email, companyId, action: "Tagex login", result: "Denied", reason: "tagex_locked", ip });
    redirect(msg("This account is locked in the Tagex apps. Try again later."));
  }

  if (!(await verifyPassword(password, f["Password Hash"]))) {
    await failure(email);
    await audit({ email, companyId, action: "Tagex login", result: "Denied", reason: "bad_password", ip });
    redirect(msg(GENERIC));
  }

  if (f.Status !== "Active") {
    await audit({ email, companyId, action: "Tagex login", result: "Denied", reason: "not_active", ip });
    redirect(msg(f.Status === "Invited" ? "Finish setting up your Tagex account using your invitation link first." : `This account is ${String(f.Status || "not active").toLowerCase()}. Contact an administrator.`));
  }
  if (f["Must Change Password"] === true) {
    redirect(msg("Please sign in to a Tagex app and choose a new password first, then come back here."));
  }

  const access = await resolveAccess(user);
  if (!access) {
    await audit({ email, companyId, action: "Tagex login", result: "Denied", reason: "no_role", ip });
    redirect(msg("This account has no access level assigned. Contact an administrator."));
  }

  if (f["MFA Enabled"] === true && f["MFA Secret"]) {
    if (!code) redirect(`/login?mfa=1&email=${encodeURIComponent(email)}`);
    if (!verifyTotp(String(f["MFA Secret"]), code)) {
      await failure(email);
      await audit({ email, companyId, action: "Tagex login", result: "Denied", reason: "bad_mfa", ip });
      redirect(`/login?mfa=1&email=${encodeURIComponent(email)}&message=${encodeURIComponent("That authentication code is not valid.")}`);
    }
  }

  // Tagex has said yes. Give the person a SYNxCRO session for the same email.
  const admin = createAdminClient();
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password: crypto.randomBytes(32).toString("base64url"), // never used: Tagex staff always sign in through Tagex
    user_metadata: { full_name: f["Full Name"] || null, identity: "tagex_iam" },
  });
  if (created.error && !/already|registered|exists/i.test(created.error.message)) redirect(msg(created.error.message));

  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = link.data?.properties?.hashed_token;
  const authUserId = link.data?.user?.id;
  if (link.error || !tokenHash || !authUserId) redirect(msg("Could not start your session. Please try again."));

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
  if (error) redirect(msg(error.message));

  await syncMembership(authUserId, companyId, user, access);
  await admin.from("login_failures").delete().eq("email", email);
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

  const tagexCompany = await identityCompanyFor(email);
  if (tagexCompany) await signInWithTagex(email, password, code, tagexCompany, ip);

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) redirect(msg(error.message));
  redirect("/app");
}

export async function signUp(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (await identityCompanyFor(email)) {
    redirect(msg("Your company signs in with its existing accounts. Use your usual email and password on the sign-in page."));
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
