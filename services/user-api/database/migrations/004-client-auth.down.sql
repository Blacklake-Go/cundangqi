LOCK TABLE auth_commands,user_sessions,user_profiles IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM auth_commands) OR EXISTS(SELECT FROM user_sessions WHERE refresh_hash IS NOT NULL)
 OR EXISTS(SELECT FROM user_profiles WHERE stage_name IS NOT NULL OR profession IS NOT NULL OR currency <> 'CNY') THEN
   RAISE EXCEPTION 'rollback refused: client auth data';
 END IF;
END $$;
ALTER TABLE user_profiles DROP COLUMN stage_name, DROP COLUMN profession, DROP COLUMN currency;
ALTER TABLE user_sessions DROP COLUMN refresh_hash, DROP COLUMN refresh_expires_at;
DROP TABLE auth_commands;
