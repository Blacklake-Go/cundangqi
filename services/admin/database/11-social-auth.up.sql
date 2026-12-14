CREATE TABLE social_auth_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  revision text NOT NULL CHECK (length(btrim(revision)) > 0),
  platform_available boolean NOT NULL DEFAULT true,
  default_fallback_region text NOT NULL DEFAULT 'cn' CHECK (default_fallback_region IN ('cn','intl')),
  providers_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  policies_json jsonb NOT NULL DEFAULT '{"autoDirectRegistration":true,"mandatoryEmailOnboarding":false,"signupBonusCredits":0,"orphanAccountSafety":true}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES admin_users(id)
);

CREATE TABLE social_auth_brand_icons (
  filename text PRIMARY KEY CHECK (filename ~ '^[a-f0-9]{24,64}\.(png|webp|jpg|jpeg)$'),
  content_type text NOT NULL CHECK (content_type IN ('image/png','image/webp','image/jpeg')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 5242880),
  uploaded_by uuid REFERENCES admin_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
