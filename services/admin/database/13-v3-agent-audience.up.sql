ALTER TABLE user_agent_connections
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN audience text NOT NULL DEFAULT 'legacy'
    CHECK (audience = 'legacy' OR audience ~ '^v3:[0-9a-f]{64}$'),
  ADD COLUMN external_user_id uuid,
  ADD COLUMN external_root_code text,
  ADD CONSTRAINT user_agent_connections_audience_subject CHECK (
    (audience = 'legacy' AND user_id IS NOT NULL AND external_user_id IS NULL AND external_root_code IS NULL) OR
    (audience <> 'legacy' AND user_id IS NULL AND external_user_id IS NOT NULL AND external_root_code IS NOT NULL)
  );
CREATE INDEX user_agent_connections_audience_created
  ON user_agent_connections(audience, created_at DESC, id DESC);
ALTER TABLE agent_call_logs
  ADD COLUMN audience text NOT NULL DEFAULT 'legacy'
    CHECK (audience = 'legacy' OR audience ~ '^v3:[0-9a-f]{64}$');
CREATE INDEX agent_call_logs_audience_created
  ON agent_call_logs(audience, created_at DESC, id DESC);
