-- Use on the user gateway's dedicated release-configuration connection.
-- The deployment owner creates cdq_client_release as a standalone LOGIN.
BEGIN;

GRANT USAGE ON SCHEMA public TO cdq_client_release;
GRANT SELECT (id, status, canonical_user_id) ON public.users TO cdq_client_release;
GRANT SELECT (id, current_version, minimum_version) ON public.platform_apps TO cdq_client_release;
GRANT SELECT (id, app_id, env, active, notice, created_at, expected_recovery_at, allow_existing_sessions) ON public.maintenance_windows TO cdq_client_release;
GRANT SELECT (id, app_id, env, key) ON public.feature_flags TO cdq_client_release;
GRANT SELECT (id, flag_id, audience, percentage, whitelist, created_at) ON public.feature_flag_rules TO cdq_client_release;

COMMIT;
