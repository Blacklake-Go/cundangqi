BEGIN;
REVOKE SELECT ON cdq_admin_reconciliation.active_differences FROM cdq_v3_admin_reader;
REVOKE USAGE ON SCHEMA cdq_admin_reconciliation FROM cdq_v3_admin_reader;
COMMIT;
