LOCK TABLE personal_export_grants IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT FROM personal_export_grants) THEN
    RAISE EXCEPTION 'cannot roll back personal export grants with issuance history';
  END IF;
END $$;
DROP TABLE personal_export_grants;
ALTER TABLE privacy_requests DROP CONSTRAINT privacy_requests_owner_ref;
