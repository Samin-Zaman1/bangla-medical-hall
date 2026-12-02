-- Login lockout that survives serverless instances.
--
-- Staff PIN and wholesaler logins used to count failed attempts in an in-memory Map. On Vercel
-- every function instance has its own memory and loses it on a cold start, so a 4-digit PIN
-- (10,000 combinations) was effectively unthrottled. The count now lives here.
--
-- begin_login_attempt claims an attempt BEFORE the password is checked, under a row lock, so a
-- burst of parallel requests can't all slip in before the lock is written: the attempt that
-- reaches the limit sets locked_until itself, and every later one is refused until it expires.
-- A successful login calls clear_login_attempts.

CREATE TABLE public.login_attempt (
  subject         TEXT PRIMARY KEY,              -- 'staff:<app_user.id>' or 'wholesaler:<wholesaler.id>'
  attempts        INTEGER NOT NULL DEFAULT 0,
  locked_until    TIMESTAMPTZ,
  last_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Default-deny, like every other table (003, 015): only service_role, which bypasses RLS.
ALTER TABLE public.login_attempt ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.login_attempt TO service_role;

-- Returns TRUE if this attempt may go ahead, FALSE while the subject is locked out.
CREATE OR REPLACE FUNCTION public.begin_login_attempt(
  p_subject         TEXT,
  p_max_attempts    INTEGER,
  p_lockout_seconds INTEGER
) RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
  v_row    public.login_attempt%ROWTYPE;
  v_window INTERVAL := make_interval(secs => p_lockout_seconds);
BEGIN
  INSERT INTO public.login_attempt (subject) VALUES (p_subject) ON CONFLICT (subject) DO NOTHING;
  SELECT * INTO v_row FROM public.login_attempt WHERE subject = p_subject FOR UPDATE;

  IF v_row.locked_until IS NOT NULL AND v_row.locked_until > now() THEN
    RETURN FALSE;
  END IF;

  -- An expired lock, or a quiet spell as long as the lockout itself, starts the count again.
  IF v_row.locked_until IS NOT NULL OR v_row.last_attempt_at < now() - v_window THEN
    v_row.attempts := 0;
  END IF;

  v_row.attempts := v_row.attempts + 1;

  UPDATE public.login_attempt
  SET attempts        = v_row.attempts,
      locked_until    = CASE WHEN v_row.attempts >= p_max_attempts THEN now() + v_window END,
      last_attempt_at = now()
  WHERE subject = p_subject;

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_login_attempts(p_subject TEXT)
RETURNS VOID
LANGUAGE sql
AS $$
  DELETE FROM public.login_attempt WHERE subject = p_subject;
$$;

-- Supabase's default privileges let anon/authenticated execute new functions. RLS already stops
-- them touching the table, but there is no reason for the public key to reach these at all.
REVOKE EXECUTE ON FUNCTION public.begin_login_attempt(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clear_login_attempts(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_login_attempt(TEXT, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.clear_login_attempts(TEXT) TO service_role;
