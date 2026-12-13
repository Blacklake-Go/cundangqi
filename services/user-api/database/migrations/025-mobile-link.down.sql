DO $$
BEGIN
  IF EXISTS(SELECT FROM mobile_identity_conflicts WHERE conflicting_credential_id IS NOT NULL
    AND (merge_id IS NOT NULL OR expires_at > clock_timestamp()))
    THEN RAISE EXCEPTION 'Cannot discard active or submitted identity link evidence';
  END IF;
END $$;
ALTER TABLE mobile_identity_conflicts DROP COLUMN conflicting_credential_id;
