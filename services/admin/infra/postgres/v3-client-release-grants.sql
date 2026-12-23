-- Apply to the Admin control plane after migrations, including 16-app-share-covers. Use a dedicated LOGIN.
BEGIN;
GRANT USAGE ON SCHEMA public TO cdq_v3_client_release;
GRANT SELECT (id,current_version,minimum_version) ON public.platform_apps TO cdq_v3_client_release;
GRANT SELECT (id,app_id,env,active,notice,created_at,expected_recovery_at,allow_existing_sessions)
  ON public.maintenance_windows TO cdq_v3_client_release;
GRANT SELECT (id,app_id,env,key) ON public.feature_flags TO cdq_v3_client_release;
GRANT SELECT (id,flag_id,audience,percentage,whitelist,created_at)
  ON public.feature_flag_rules TO cdq_v3_client_release;
GRANT SELECT (id,friend_image_url,timeline_image_url,updated_at)
  ON public.admin_app_share_covers TO cdq_v3_client_release;
COMMIT;
