-- Empty development databases / rehearsals only. Never erase newly issued IDs or cases.
DO $$
BEGIN
  IF EXISTS (SELECT FROM users) OR EXISTS (SELECT FROM support_tickets)
     OR EXISTS (SELECT FROM admin_export_jobs) THEN
    RAISE EXCEPTION 'restore a pre-migration backup instead of discarding identity or case history';
  END IF;
END $$;
DROP TABLE settlement_adjustments;
DROP TRIGGER lock_items ON reconciliation_items;
DROP TRIGGER lock_statements ON reconciliation_statements;
DROP TRIGGER lock_reconciliation_audit ON reconciliation_audit_logs;
DROP TRIGGER lock_audit ON audit_logs;
DROP TRIGGER lock_payments ON payment_records;
DROP TRIGGER lock_transactions ON transactions;
DROP FUNCTION protect_ledger();
DROP TABLE admin_export_download_grants, admin_export_jobs, admin_sensitive_access_grants,
  user_merge_records, user_data_requests, user_security_events, support_tickets;
DROP TRIGGER refresh_channel ON refresh_tokens;
DROP FUNCTION record_login_channel();
DROP INDEX refresh_owner, refresh_activity;
ALTER TABLE refresh_tokens DROP COLUMN last_seen_at, DROP COLUMN installation_id, DROP COLUMN channel_account_id;
DROP TABLE user_installations, user_identity_credentials;
DROP TRIGGER create_first_channel ON users;
DROP FUNCTION first_channel_account();
DROP TABLE user_channel_accounts;
DROP FUNCTION issue_channel_code();
DROP TRIGGER issue_root ON users;
DROP FUNCTION issue_root_code();
DROP FUNCTION new_account_suffix();
ALTER TABLE users DROP COLUMN root_code, DROP COLUMN canonical_user_id, DROP COLUMN first_registered_channel,
  DROP COLUMN delete_after, ALTER COLUMN wechat_openid SET NOT NULL;
