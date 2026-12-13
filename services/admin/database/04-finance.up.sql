-- Bind reviewed snapshots to the existing statements and line items.
CREATE TABLE admin_monthly_snapshots (
  statement_id uuid PRIMARY KEY REFERENCES reconciliation_statements,
  approval_id uuid NOT NULL UNIQUE REFERENCES admin_approval_requests,
  digest char(64) NOT NULL UNIQUE CHECK(digest ~ '^[0-9a-f]{64}$')
);
CREATE TRIGGER immutable_snapshot_index BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_monthly_snapshots
  FOR EACH STATEMENT EXECUTE FUNCTION protect_ledger();
CREATE FUNCTION reject_snapshot_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid;
BEGIN
  IF TG_OP='INSERT' THEN target:=NEW.statement_id; ELSE target:=OLD.id; END IF;
  IF EXISTS(SELECT FROM admin_monthly_snapshots WHERE statement_id=target) THEN
    RAISE EXCEPTION 'immutable monthly snapshot';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER immutable_monthly_header BEFORE UPDATE ON reconciliation_statements
  FOR EACH ROW EXECUTE FUNCTION reject_snapshot_change();
CREATE TRIGGER immutable_monthly_lines BEFORE INSERT ON reconciliation_items
  FOR EACH ROW EXECUTE FUNCTION reject_snapshot_change();

CREATE TABLE admin_finance_export_grants (
  approval_id uuid PRIMARY KEY,
  admin_id uuid NOT NULL,
  transaction_ids uuid[] NOT NULL CHECK(cardinality(transaction_ids) BETWEEN 1 AND 500),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '15 minutes',
  used_at timestamptz, revoked_at timestamptz,
  FOREIGN KEY (approval_id,admin_id) REFERENCES admin_approval_requests(id,requester_id),
  CHECK (used_at IS NULL OR revoked_at IS NULL)
);
CREATE INDEX finance_export_owner ON admin_finance_export_grants(admin_id,expires_at DESC)
  WHERE revoked_at IS NULL AND used_at IS NULL;
