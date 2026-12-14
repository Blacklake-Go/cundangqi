ALTER TABLE public.user_profiles
  ADD COLUMN full_name text CHECK (full_name IS NULL OR (length(btrim(full_name)) >= 1 AND length(btrim(full_name)) <= 80)),
  ADD COLUMN avatar_source text CHECK (avatar_source IS NULL OR avatar_source IN (
    'third_party_wechat',
    'third_party_google',
    'third_party_apple',
    'third_party_qq',
    'third_party_x',
    'third_party_douyin',
    'third_party_bilibili',
    'third_party_tiktok',
    'user_upload'
  )),
  ADD COLUMN avatar_updated_at timestamptz;

UPDATE public.user_profiles
SET full_name = nickname
WHERE full_name IS NULL AND nickname IS NOT NULL;

UPDATE public.user_profiles
SET avatar_source = 'third_party_wechat',
    avatar_updated_at = COALESCE(avatar_updated_at, updated_at)
WHERE avatar_url IS NOT NULL AND avatar_source IS NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cdq_v3_admin_reader') THEN
    GRANT SELECT (full_name, avatar_source, avatar_updated_at) ON public.user_profiles TO cdq_v3_admin_reader;
  END IF;
END $$;
