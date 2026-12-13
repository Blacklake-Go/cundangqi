-- Refuse any nonempty admin schema, even when no administrator is active.
DO $$ DECLARE item text; occupied boolean;
BEGIN
  FOR item IN SELECT tablename FROM pg_tables WHERE schemaname='public' AND left(tablename,6)='admin_' LOOP
    EXECUTE format('LOCK TABLE %I IN ACCESS EXCLUSIVE MODE',item);
    EXECUTE format('SELECT EXISTS(SELECT FROM %I)',item) INTO occupied;
    IF occupied THEN RAISE EXCEPTION 'rollback refused: nonempty %',item; END IF;
  END LOOP;
END $$;
-- Restore from a verified backup first if the schema has live administrative records.
DROP TABLE admin_audit_events, admin_approval_decisions, admin_approval_requests;
DROP FUNCTION refuse_admin_history_change();
DROP TABLE admin_role_permissions, admin_user_roles, admin_permissions, admin_roles;
DROP TABLE admin_rate_limits, admin_ip_allowlist, admin_sessions, admin_password_resets,
  admin_recovery_codes, admin_mfa_credentials, admin_credentials, admin_users;
