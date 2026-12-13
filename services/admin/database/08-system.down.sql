-- Reverting with pending enrollments must fail instead of automatically enabling accounts.
ALTER TABLE admin_users DROP CONSTRAINT admin_users_status_check;
ALTER TABLE admin_users ADD CONSTRAINT admin_users_status_check CHECK (status IN ('active','disabled'));
ALTER TABLE admin_users DROP COLUMN revision;
DROP TABLE admin_system_changes, admin_restore_requests, admin_backup_snapshots, admin_system_settings,
  admin_revoked_permissions, admin_enrollment_requests;
