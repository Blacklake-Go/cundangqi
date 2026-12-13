LOCK TABLE admin_command_keys IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM admin_command_keys) THEN
 RAISE EXCEPTION 'rollback refused: admin commands exist';
 END IF;
END $$;
DROP INDEX active_export_review;
DROP TABLE admin_command_keys;
