import { getSupabaseAdmin } from "@/lib/supabase/server";

export const MAX_LOGIN_ATTEMPTS = 5;
export const LOGIN_LOCKOUT_SECONDS = 5 * 60;

/** Who is signing in. Only ever built from an id that exists, so the table stays bounded. */
export type LoginSubject = `staff:${number}` | `wholesaler:${number}`;

/**
 * Claims one login attempt for `subject` before the password is checked (see
 * 016_login_attempt.sql). Returns false while the subject is locked out. Throws if the database
 * can't be reached, so callers fail closed rather than skipping the limit.
 */
export async function beginLoginAttempt(subject: LoginSubject): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin().rpc("begin_login_attempt", {
    p_subject: subject,
    p_max_attempts: MAX_LOGIN_ATTEMPTS,
    p_lockout_seconds: LOGIN_LOCKOUT_SECONDS,
  });
  if (error) {
    throw new Error(`begin_login_attempt failed: ${error.message}`, { cause: error });
  }
  return data === true;
}

/** Resets the count after a successful login. Best effort: a failure here must not block sign-in. */
export async function clearLoginAttempts(subject: LoginSubject): Promise<void> {
  await getSupabaseAdmin().rpc("clear_login_attempts", { p_subject: subject });
}
