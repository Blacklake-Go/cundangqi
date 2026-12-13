ALTER TABLE admin_users DROP CONSTRAINT admin_users_status_check;
ALTER TABLE admin_users ADD CONSTRAINT admin_users_status_check CHECK (status IN ('active','disabled','pending_enrollment'));
ALTER TABLE admin_users ADD COLUMN revision integer NOT NULL DEFAULT 0;

CREATE TABLE admin_enrollment_requests (
  approval_id uuid PRIMARY KEY REFERENCES admin_approval_requests,
  email text NOT NULL
);
CREATE TABLE admin_revoked_permissions (
  role text NOT NULL REFERENCES admin_roles CHECK (role <> 'role_super_admin'),
  permission text NOT NULL REFERENCES admin_permissions,
  approval_id uuid NOT NULL UNIQUE REFERENCES admin_approval_requests,
  PRIMARY KEY (role,permission)
);
CREATE TABLE admin_system_settings (
  approval_id uuid PRIMARY KEY REFERENCES admin_approval_requests,
  period_day smallint NOT NULL CHECK (period_day BETWEEN 1 AND 28),
  base_currency text NOT NULL CHECK (base_currency IN ('CNY','USD','EUR')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE admin_backup_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  encrypted_bytes bigint NOT NULL CHECK (encrypted_bytes > 0),
  digest text NOT NULL UNIQUE CHECK (digest ~ '^[0-9a-f]{64}$'),
  captured_at timestamptz NOT NULL,
  verified_at timestamptz CHECK (verified_at >= captured_at)
);
CREATE TABLE admin_restore_requests (
  approval_id uuid PRIMARY KEY REFERENCES admin_approval_requests,
  snapshot_id uuid NOT NULL REFERENCES admin_backup_snapshots,
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'awaiting_manual_restore' CHECK (status IN ('awaiting_manual_restore','cancelled','completed'))
);
CREATE TABLE admin_system_changes (
  approval_id uuid PRIMARY KEY REFERENCES admin_approval_requests,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER protect_admin_changes BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_system_changes
FOR EACH STATEMENT EXECUTE FUNCTION refuse_admin_history_change();
