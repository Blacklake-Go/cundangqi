CREATE TABLE admin_commands (
 actor_id uuid NOT NULL REFERENCES admin_users,
 key uuid NOT NULL,
 digest text NOT NULL,
 result jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(actor_id,key)
);
