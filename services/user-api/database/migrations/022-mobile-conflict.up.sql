-- The original 409 request identifies a short-lived case, never a user-supplied account.
CREATE TABLE mobile_identity_conflicts (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES user_sessions,
  current_phone_id uuid NOT NULL REFERENCES user_identity_credentials,
  other_phone_id uuid NOT NULL REFERENCES user_identity_credentials,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '10 minutes'),
  challenge_id uuid UNIQUE REFERENCES mobile_login_challenges,
  verified_at timestamptz,
  preview_id uuid UNIQUE,
  preview jsonb,
  merge_id uuid UNIQUE REFERENCES user_merge_records,
  CHECK (current_phone_id <> other_phone_id),
  CHECK ((verified_at IS NULL) = (preview_id IS NULL) AND (preview_id IS NULL) = (preview IS NULL)),
  CHECK (verified_at IS NULL OR (challenge_id IS NOT NULL AND verified_at < expires_at)),
  CHECK (merge_id IS NULL OR verified_at IS NOT NULL)
);
CREATE INDEX mobile_conflict_expiry ON mobile_identity_conflicts(expires_at) WHERE merge_id IS NULL;
