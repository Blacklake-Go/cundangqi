-- Pre-authentication only. No Apple token, authorization code, phone or client profile is stored.
CREATE TABLE mobile_apple_attempts (
  state uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nonce_hash bytea NOT NULL CHECK(octet_length(nonce_hash)=32),
  installation_hash bytea NOT NULL CHECK(octet_length(installation_hash)=32),
  client_id text NOT NULL,
  terms uuid NOT NULL REFERENCES legal_documents,
  privacy uuid NOT NULL REFERENCES legal_documents,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '5 minutes'),
  claimed_at timestamptz,
  existing_id uuid REFERENCES user_identity_credentials,
  ticket_hash bytea UNIQUE CHECK(octet_length(ticket_hash)=32),
  subject_hash bytea CHECK(octet_length(subject_hash)=32),
  encrypted_subject bytea CHECK(octet_length(encrypted_subject)>=29),
  CHECK ((ticket_hash IS NULL)=(subject_hash IS NULL) AND
         (ticket_hash IS NULL)=(encrypted_subject IS NULL)),
  CHECK (ticket_hash IS NULL OR claimed_at IS NOT NULL)
);
CREATE INDEX apple_attempt_expiry ON mobile_apple_attempts(expires_at);
CREATE INDEX apple_attempt_installation ON mobile_apple_attempts(installation_hash,created_at);
