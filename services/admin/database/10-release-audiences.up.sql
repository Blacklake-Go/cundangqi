ALTER TABLE feature_flag_rules ADD COLUMN audience text NOT NULL DEFAULT 'legacy'
  CHECK (audience='legacy' OR audience ~ '^v3:[0-9a-f]{64}$');
CREATE INDEX flag_audience_latest ON feature_flag_rules(flag_id,audience,created_at DESC,id DESC);
