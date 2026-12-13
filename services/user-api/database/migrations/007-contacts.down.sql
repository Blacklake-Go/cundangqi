LOCK TABLE followup_logs,schedule_drafts IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS(SELECT FROM schedule_drafts WHERE encrypted_contact IS NOT NULL)
    OR EXISTS(SELECT FROM followup_logs WHERE method='created') THEN
    RAISE EXCEPTION 'rollback refused: protected draft contacts or lead creation history';
  END IF;
END $$;
DROP VIEW client_collaboration_history;
DROP INDEX business_history,active_client_followups,followup_timeline;
DROP TRIGGER followup_log_immutable ON followup_logs;
ALTER TABLE followup_logs DROP CONSTRAINT followup_logs_method_check,
  ADD CONSTRAINT followup_logs_method_check CHECK (method IN ('wechat','phone','offline'));
ALTER TABLE schedule_drafts DROP COLUMN encrypted_contact;
