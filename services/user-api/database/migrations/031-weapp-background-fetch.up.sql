CREATE TABLE public.weapp_fetch_tokens (
  installation_id uuid PRIMARY KEY REFERENCES public.user_installations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX weapp_fetch_tokens_user_idx ON public.weapp_fetch_tokens(user_id);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cdq_v3_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.weapp_fetch_tokens TO cdq_v3_app;
  END IF;
END $$;
