ALTER TABLE schedule_drafts ADD COLUMN encrypted_contact bytea
  CHECK (encrypted_contact IS NULL OR octet_length(encrypted_contact)>=29);
ALTER TABLE followup_logs DROP CONSTRAINT followup_logs_method_check,
  ADD CONSTRAINT followup_logs_method_check CHECK (method IN ('created','wechat','phone','offline'));
CREATE TRIGGER followup_log_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
  ON followup_logs FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE INDEX followup_timeline ON followup_logs(user_id,followup_id,created_at DESC,id);
CREATE INDEX active_client_followups ON business_followups(user_id,client_id) WHERE deleted_at IS NULL;
CREATE INDEX business_history ON business_events(user_id,entity_id,created_at DESC);
CREATE VIEW client_collaboration_history AS
  SELECT user_id,client_id,id AS schedule_id,title,status,start_at,end_at,currency,quote_amount
    FROM schedules WHERE client_id IS NOT NULL AND deleted_at IS NULL;
