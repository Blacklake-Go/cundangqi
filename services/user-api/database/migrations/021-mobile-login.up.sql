-- A login challenge precedes proof of identity. No user exists yet on first login.
CREATE TABLE mobile_login_challenges (
  id uuid PRIMARY KEY,
  phone_hash bytea NOT NULL CHECK(octet_length(phone_hash)=32),
  installation_hash bytea NOT NULL CHECK(octet_length(installation_hash)=32),
  channel account_channel NOT NULL CHECK(channel IN ('ios','android')),
  code_mac bytea NOT NULL CHECK(octet_length(code_mac)=32),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  delivered_at timestamptz,
  consumed_at timestamptz,
  attempts smallint NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5)
);
CREATE INDEX challenge_phone ON mobile_login_challenges(phone_hash, issued_at);
CREATE INDEX challenge_installation ON mobile_login_challenges(installation_hash, issued_at);
