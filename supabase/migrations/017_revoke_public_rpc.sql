-- Take the app's database functions away from the public API key.
--
-- Supabase exposes every function in `public` over its REST API (/rest/v1/rpc/<name>), and its
-- default privileges grant EXECUTE on new functions to anon and authenticated. So anyone holding
-- the public anon key could call create_sale, adjust_batch_quantity, record_credit_payment, ...
-- directly. Today that fails anyway: the functions are SECURITY INVOKER and RLS denies anon every
-- table (003, 015). But that leaves a single layer between the public key and the business logic,
-- and one SECURITY DEFINER function or one permissive policy would open it.
--
-- The app only calls these functions server-side with the service_role key, so nothing else needs
-- them. Revoke EXECUTE from PUBLIC, anon and authenticated on every function in the schema, and
-- change the default privileges so functions added by later migrations start out the same way.
-- service_role keeps its explicit grants (and its default privilege), so the app is unaffected.

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- Two statements because they undo two different defaults. Supabase's grant to anon and
-- authenticated is per-schema, so it is revoked per-schema. EXECUTE for PUBLIC is Postgres's
-- built-in default, and per-schema default privileges can only add to that, never take away
-- (see ALTER DEFAULT PRIVILEGES in the Postgres docs), so that revoke has to be global. It only
-- affects functions created by the role running migrations, and this app keeps all of its
-- functions in public.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
