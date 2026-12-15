UPDATE admin_sessions SET revoked_at=now() WHERE password_verified_at IS NOT NULL AND revoked_at IS NULL;
ALTER TABLE admin_sessions DROP COLUMN password_verified_at;
