LOCK TABLE admin_auth_commands IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS(SELECT FROM admin_auth_commands) THEN
    RAISE EXCEPTION 'rollback refused: nonempty administrator command history';
  END IF;
END $$;
DROP TABLE admin_auth_commands;
