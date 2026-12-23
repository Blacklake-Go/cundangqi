ALTER TABLE support_tickets
  ADD COLUMN category text NOT NULL DEFAULT 'general'
    CHECK (category IN ('general', 'bug', 'feature', 'experience', 'other')),
  ADD COLUMN description text NOT NULL DEFAULT '',
  ADD COLUMN client_source text NOT NULL DEFAULT 'admin',
  ADD COLUMN client_meta jsonb NOT NULL DEFAULT '{}'::jsonb;
