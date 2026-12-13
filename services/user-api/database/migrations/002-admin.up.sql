CREATE TABLE admin_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL CHECK (email = lower(email)),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE admin_credentials (
  admin_id uuid PRIMARY KEY REFERENCES admin_users,
  password_hash text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE admin_mfa_credentials (
  admin_id uuid PRIMARY KEY REFERENCES admin_users,
  encrypted_secret text NOT NULL,
  last_step bigint NOT NULL DEFAULT -1
);
CREATE TABLE admin_recovery_codes (
  admin_id uuid NOT NULL REFERENCES admin_users,
  code_hash text NOT NULL,
  used_at timestamptz,
  PRIMARY KEY (admin_id, code_hash)
);
CREATE TABLE admin_password_resets (
  admin_id uuid PRIMARY KEY REFERENCES admin_users,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE admin_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES admin_users,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  mfa_at timestamptz,
  revoked_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX admin_active_sessions ON admin_sessions(admin_id) WHERE revoked_at IS NULL;
CREATE TABLE admin_ip_allowlist (
  network cidr PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE admin_rate_limits (
  bucket text PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX admin_limits_expiry ON admin_rate_limits(expires_at);
CREATE TABLE admin_roles (role text PRIMARY KEY);
CREATE TABLE admin_permissions (permission text PRIMARY KEY);
CREATE TABLE admin_user_roles (
  admin_id uuid NOT NULL REFERENCES admin_users,
  role text NOT NULL REFERENCES admin_roles,
  PRIMARY KEY (admin_id, role)
);
CREATE TABLE admin_role_permissions (
  role text NOT NULL REFERENCES admin_roles,
  permission text NOT NULL REFERENCES admin_permissions,
  PRIMARY KEY (role, permission)
);

CREATE TABLE admin_approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES admin_users,
  module text NOT NULL,
  action text NOT NULL,
  resource_id text NOT NULL,
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  permission text NOT NULL REFERENCES admin_permissions,
  approve_permission text NOT NULL REFERENCES admin_permissions CHECK (approve_permission LIKE '%:approve'),
  payload jsonb NOT NULL DEFAULT '{}',
  ticket text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key text NOT NULL,
  UNIQUE(requester_id,idempotency_key),
  UNIQUE(id,requester_id)
);
CREATE INDEX admin_review_queue ON admin_approval_requests(module,status,created_at DESC);
CREATE TABLE admin_approval_decisions (
  approval_id uuid PRIMARY KEY,
  requester_id uuid NOT NULL,
  reviewer_id uuid NOT NULL REFERENCES admin_users,
  decision text NOT NULL CHECK (decision IN ('approved','rejected')),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (approval_id,requester_id) REFERENCES admin_approval_requests(id,requester_id),
  CHECK (reviewer_id <> requester_id)
);
CREATE TABLE admin_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_admin_id uuid REFERENCES admin_users,
  actor_role text,
  module text NOT NULL,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text,
  before_diff jsonb,
  after_diff jsonb,
  reason text,
  request_id text NOT NULL,
  approval_id uuid REFERENCES admin_approval_requests,
  ip text,
  device text,
  outcome text NOT NULL CHECK (outcome IN ('success','failure','denied')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX admin_audit_recent ON admin_audit_events(created_at DESC);
CREATE INDEX admin_audit_target ON admin_audit_events(resource_id,created_at DESC);
CREATE INDEX admin_audit_request ON admin_audit_events(request_id);
CREATE FUNCTION refuse_admin_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'append-only admin history' USING ERRCODE='42501';
END $$;
CREATE TRIGGER protect_admin_history BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_audit_events
FOR EACH STATEMENT EXECUTE FUNCTION refuse_admin_history_change();
CREATE TRIGGER protect_admin_decisions BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_approval_decisions
FOR EACH STATEMENT EXECUTE FUNCTION refuse_admin_history_change();
