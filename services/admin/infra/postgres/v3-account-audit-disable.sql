BEGIN;
REVOKE SELECT ON cdq_admin_account_audit.account_reviews FROM cdq_v3_admin_reader;
REVOKE USAGE ON SCHEMA cdq_admin_account_audit FROM cdq_v3_admin_reader;
COMMIT;
