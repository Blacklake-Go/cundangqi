ALTER TABLE privacy_requests ADD CONSTRAINT privacy_requests_owner_ref UNIQUE(id,user_id);
CREATE TABLE personal_export_grants (
  request_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  token_hash bytea UNIQUE NOT NULL CHECK(octet_length(token_hash)=32),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK(expires_at>issued_at),
  used_at timestamptz,
  FOREIGN KEY(request_id,user_id) REFERENCES privacy_requests(id,user_id)
);
