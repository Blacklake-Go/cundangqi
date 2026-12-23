ALTER TABLE public.user_profiles
  ADD COLUMN qq_profile jsonb CHECK (
    qq_profile IS NULL OR (
      jsonb_typeof(qq_profile) = 'object'
      AND octet_length(qq_profile::text) <= 32768
    )
  ),
  ADD COLUMN qq_profile_updated_at timestamptz;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cdq_v3_admin_reader') THEN
    GRANT SELECT (qq_profile, qq_profile_updated_at)
      ON public.user_profiles TO cdq_v3_admin_reader;
  END IF;
END $$;
