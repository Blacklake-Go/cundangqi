DO $$
BEGIN
  IF EXISTS (SELECT FROM admin_monthly_snapshots) OR EXISTS (SELECT FROM admin_finance_export_grants)
     OR EXISTS (SELECT FROM admin_approval_requests WHERE action IN ('finance.snapshot','finance.export')) THEN
    RAISE EXCEPTION 'financial history exists: restore a reviewed backup instead of removing protections';
  END IF;
END $$;
DROP TABLE admin_finance_export_grants;
DROP TRIGGER immutable_monthly_lines ON reconciliation_items;
DROP TRIGGER immutable_monthly_header ON reconciliation_statements;
DROP FUNCTION reject_snapshot_change();
DROP TABLE admin_monthly_snapshots;
