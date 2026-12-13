CREATE TABLE admin_auth_commands (
  idempotency_key uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX admin_auth_commands_created ON admin_auth_commands(created_at);
