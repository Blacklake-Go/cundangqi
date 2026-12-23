ALTER TABLE public.user_profiles
  DROP COLUMN IF EXISTS qq_profile_updated_at,
  DROP COLUMN IF EXISTS qq_profile;
