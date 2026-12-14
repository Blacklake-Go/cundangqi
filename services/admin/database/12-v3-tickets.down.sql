DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM support_tickets WHERE audience <> 'legacy') THEN
    RAISE EXCEPTION 'rollback refused: V3 support tickets exist';
  END IF;
END $$;
DROP INDEX IF EXISTS support_tickets_audience_created;
ALTER TABLE support_tickets
  DROP CONSTRAINT IF EXISTS support_tickets_audience_subject,
  DROP COLUMN IF EXISTS external_root_code,
  DROP COLUMN IF EXISTS external_user_id,
  DROP COLUMN IF EXISTS audience;
