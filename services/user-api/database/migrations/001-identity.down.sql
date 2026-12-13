-- Rehearsal only. Refuse rollback once the database has accepted any identity.
LOCK TABLE users, reserved_codes IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS(SELECT FROM users) OR EXISTS(SELECT FROM reserved_codes) THEN
    RAISE EXCEPTION 'rollback refused: nonempty identity database';
  END IF;
END $$;
DROP TABLE user_phone_verifications, user_merge_records, user_identity_events, user_sessions,
  user_installations, user_identity_credentials, user_channel_accounts, users, reserved_codes;
DROP FUNCTION protect_credential(), reserve_code(), reject_change();
DROP TYPE account_channel;
