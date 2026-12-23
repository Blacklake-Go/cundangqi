ALTER TABLE public.user_profiles
  ADD COLUMN wechat_profile jsonb CHECK (
    wechat_profile IS NULL OR (
      jsonb_typeof(wechat_profile) = 'object'
      AND octet_length(wechat_profile::text) <= 32768
    )
  ),
  ADD COLUMN wechat_profile_updated_at timestamptz;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cdq_v3_admin_reader') THEN
    GRANT SELECT (wechat_profile, wechat_profile_updated_at)
      ON public.user_profiles TO cdq_v3_admin_reader;
  END IF;
END $$;
