LOCK TABLE reminders,notification_preferences IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM reminders) OR EXISTS(SELECT FROM notification_preferences) THEN
  RAISE EXCEPTION 'rollback refused: nonempty reminders or preferences';
 END IF;
END $$;
DROP FUNCTION active_reminders(uuid);
DROP TABLE reminders,notification_preferences;
