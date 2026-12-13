DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM mobile_identity_conflicts WHERE merge_id IS NOT NULL)
    THEN RAISE EXCEPTION 'Cannot discard submitted merge evidence';
  END IF;
END $$;
DROP TABLE mobile_identity_conflicts;
