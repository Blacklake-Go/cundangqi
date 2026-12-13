DROP TRIGGER lock_maintenance_history ON maintenance_windows;
ALTER TABLE maintenance_windows
  DROP COLUMN expected_recovery_at,
  DROP COLUMN allow_existing_sessions;
