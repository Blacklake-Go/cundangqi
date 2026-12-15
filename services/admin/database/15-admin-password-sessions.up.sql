ALTER TABLE admin_sessions ADD COLUMN password_verified_at timestamptz;
ALTER TABLE admin_sessions ADD CONSTRAINT admin_sessions_one_verification_method
  CHECK (mfa_at IS NULL OR password_verified_at IS NULL);

UPDATE admin_sessions s SET revoked_at=now()
WHERE s.revoked_at IS NULL AND EXISTS (
  SELECT FROM admin_user_roles r WHERE r.admin_id=s.admin_id AND r.role='role_super_admin'
);
