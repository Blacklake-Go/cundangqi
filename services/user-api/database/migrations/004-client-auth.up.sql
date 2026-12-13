CREATE TABLE auth_commands (
  idempotency_key uuid PRIMARY KEY,
  operation text NOT NULL CHECK(length(operation)>0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_command_age ON auth_commands(created_at);
ALTER TABLE user_sessions ADD COLUMN refresh_hash bytea UNIQUE CHECK(octet_length(refresh_hash)=32),
  ADD COLUMN refresh_expires_at timestamptz,
  ADD CHECK((refresh_hash IS NULL)=(refresh_expires_at IS NULL)),
  ADD CHECK(refresh_expires_at>=expires_at);
ALTER TABLE user_profiles ADD COLUMN stage_name text CHECK(length(stage_name)<=100),
  ADD COLUMN profession text CHECK(profession IN ('streamer','actor','model','creator')),
  ADD COLUMN currency text NOT NULL DEFAULT 'CNY' CHECK(currency IN ('CNY','USD','HKD'));
