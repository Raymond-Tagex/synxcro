import "server-only";
import crypto from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Give a person who has already been verified (by the SYNxCRO directory or by Tagex) a SYNxCRO session
 * for their email. Their Supabase account gets a random password nobody knows, so this is the only way in.
 * Returns the auth user id, or an error message.
 */
export async function startSession(email: string, fullName: string | null): Promise<{ userId?: string; error?: string }> {
  const admin = createAdminClient();
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password: crypto.randomBytes(32).toString("base64url"),
    user_metadata: { full_name: fullName },
  });
  if (created.error && !/already|registered|exists/i.test(created.error.message)) return { error: created.error.message };

  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = link.data?.properties?.hashed_token;
  const userId = link.data?.user?.id;
  if (link.error || !tokenHash || !userId) return { error: "Could not start your session. Please try again." };

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
  if (error) return { error: error.message };
  return { userId };
}
