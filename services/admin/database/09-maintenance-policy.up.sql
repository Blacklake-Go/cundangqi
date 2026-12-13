ALTER TABLE maintenance_windows
  ADD COLUMN expected_recovery_at timestamptz,
  ADD COLUMN allow_existing_sessions boolean;

CREATE TRIGGER lock_maintenance_history BEFORE UPDATE OR DELETE OR TRUNCATE ON maintenance_windows
  FOR EACH STATEMENT EXECUTE FUNCTION protect_ledger();
