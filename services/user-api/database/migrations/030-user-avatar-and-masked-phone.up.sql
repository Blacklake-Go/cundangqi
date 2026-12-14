ALTER TABLE public.user_profiles
  ADD COLUMN avatar_url text CHECK (length(avatar_url) <= 87500);
ALTER TABLE public.user_identity_credentials
  ADD COLUMN phone_masked text CHECK (phone_masked IS NULL OR (provider='phone' AND length(phone_masked) BETWEEN 4 AND 32));
