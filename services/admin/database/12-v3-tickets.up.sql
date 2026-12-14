ALTER TABLE support_tickets
  ADD COLUMN audience text NOT NULL DEFAULT 'legacy'
    CHECK (audience = 'legacy' OR audience ~ '^v3:[0-9a-f]{64}$'),
  ADD COLUMN external_user_id uuid,
  ADD COLUMN external_root_code text,
  ADD CONSTRAINT support_tickets_audience_subject CHECK (
    (audience = 'legacy' AND external_user_id IS NULL AND external_root_code IS NULL) OR
    (audience <> 'legacy' AND user_id IS NULL AND external_user_id IS NOT NULL AND external_root_code IS NOT NULL)
  );
CREATE INDEX support_tickets_audience_created ON support_tickets(audience, created_at DESC, id DESC);
