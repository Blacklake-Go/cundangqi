BEGIN;
REVOKE SELECT ON cdq_admin_privacy_audit.deletion_status FROM cdq_v3_admin_reader;
REVOKE USAGE ON SCHEMA cdq_admin_privacy_audit FROM cdq_v3_admin_reader;
COMMIT;
