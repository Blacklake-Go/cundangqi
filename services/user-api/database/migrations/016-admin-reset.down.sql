LOCK TABLE admin_password_resets IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM admin_password_resets WHERE delivery_id IS NOT NULL) THEN
 RAISE EXCEPTION 'rollback refused: active password reset data';
 END IF;
END $$;
ALTER TABLE admin_password_resets DROP COLUMN delivery_id,DROP COLUMN attempts,DROP COLUMN next_attempt,DROP COLUMN delivered_at;
