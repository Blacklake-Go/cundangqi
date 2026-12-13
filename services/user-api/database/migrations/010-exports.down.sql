LOCK TABLE export_jobs IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM export_jobs) THEN RAISE EXCEPTION 'rollback refused: nonempty export history'; END IF;
END $$;
DROP TABLE export_jobs;
