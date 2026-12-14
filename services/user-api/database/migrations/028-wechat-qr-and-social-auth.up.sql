ALTER TABLE public.user_identity_credentials
  DROP CONSTRAINT user_identity_credentials_provider_check,
  ADD CONSTRAINT user_identity_credentials_provider_check CHECK (
    provider IN (
      'phone',
      'wechat_openid',
      'wechat_unionid',
      'apple_subject',
      'google_subject',
      'qq_subject',
      'douyin_subject',
      'bilibili_subject',
      'x_subject',
      'tiktok_subject',
      'instagram_subject'
    )
  );

CREATE TABLE public.wechat_qr_login_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scene text UNIQUE NOT NULL CHECK (scene ~ '^[A-Za-z0-9_]{8,32}$'),
  poll_token_hash bytea UNIQUE NOT NULL CHECK (octet_length(poll_token_hash) = 32),
  installation_hash bytea NOT NULL CHECK (octet_length(installation_hash) = 32),
  terms_document_id uuid NOT NULL REFERENCES public.legal_documents(id),
  privacy_document_id uuid NOT NULL REFERENCES public.legal_documents(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','scanned','confirmed','consumed','expired','cancelled')),
  user_id uuid REFERENCES public.users(id),
  scanned_at timestamptz,
  confirmed_at timestamptz,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at)
);
CREATE INDEX wechat_qr_sessions_expires_idx ON public.wechat_qr_login_sessions(expires_at) WHERE status IN ('pending','scanned','confirmed');

CREATE TABLE public.social_oauth_states (
  state_hash bytea PRIMARY KEY CHECK (octet_length(state_hash) = 32),
  provider text NOT NULL CHECK (provider IN ('qq','wechat','douyin','bilibili','google','x','tiktok')),
  code_verifier text,
  browser_binding_hash bytea NOT NULL CHECK (octet_length(browser_binding_hash) = 32),
  installation_hash bytea NOT NULL CHECK (octet_length(installation_hash) = 32),
  terms_document_id uuid NOT NULL REFERENCES public.legal_documents(id),
  privacy_document_id uuid NOT NULL REFERENCES public.legal_documents(id),
  next_path text NOT NULL DEFAULT '/workspace/',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  consumed_at timestamptz
);

CREATE TABLE public.social_oauth_tickets (
  ticket_hash bytea PRIMARY KEY CHECK (octet_length(ticket_hash) = 32),
  provider text NOT NULL,
  user_id uuid NOT NULL REFERENCES public.users(id),
  installation_hash bytea NOT NULL CHECK (octet_length(installation_hash) = 32),
  terms_document_id uuid NOT NULL REFERENCES public.legal_documents(id),
  privacy_document_id uuid NOT NULL REFERENCES public.legal_documents(id),
  next_path text NOT NULL DEFAULT '/workspace/',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  consumed_at timestamptz
);
