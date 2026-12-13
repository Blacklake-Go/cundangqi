-- Restore from a verified backup first if the schema has live administrative records.
DROP TABLE admin_audit_events, admin_approval_decisions, admin_approval_requests;
DROP FUNCTION refuse_admin_history_change();
DROP TABLE admin_role_permissions, admin_user_roles, admin_permissions, admin_roles;
DROP TABLE admin_rate_limits, admin_ip_allowlist, admin_sessions, admin_password_resets,
  admin_recovery_codes, admin_mfa_credentials, admin_credentials, admin_users;
