DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM user_agent_connections WHERE audience <> 'legacy')
     OR EXISTS (SELECT 1 FROM agent_call_logs WHERE audience <> 'legacy') THEN
    RAISE EXCEPTION 'rollback refused: V3 agent connections or call logs exist';
  END IF;
END $$;
DROP INDEX IF EXISTS agent_call_logs_audience_created;
ALTER TABLE agent_call_logs DROP COLUMN IF EXISTS audience;
DROP INDEX IF EXISTS user_agent_connections_audience_created;
ALTER TABLE user_agent_connections
  DROP CONSTRAINT IF EXISTS user_agent_connections_audience_subject,
  DROP COLUMN IF EXISTS external_root_code,
  DROP COLUMN IF EXISTS external_user_id,
  DROP COLUMN IF EXISTS audience,
  ALTER COLUMN user_id SET NOT NULL;
