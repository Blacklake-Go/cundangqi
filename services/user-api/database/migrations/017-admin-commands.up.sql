CREATE TABLE admin_command_keys (
 actor_id uuid NOT NULL REFERENCES admin_users,
 command_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(actor_id,command_id)
);
CREATE UNIQUE INDEX active_export_review ON admin_approval_requests(resource_id)
 WHERE module='privacy' AND action='export' AND status='pending';
