DO $$
BEGIN
  IF EXISTS(SELECT FROM mobile_oauth_attempts WHERE (provider<>'apple' OR channel<>'ios') AND expires_at>clock_timestamp())
    THEN RAISE EXCEPTION 'Wait for active non-Apple sign-in attempts to expire';
  END IF;
END $$;
DROP VIEW mobile_apple_attempts;
DELETE FROM mobile_oauth_attempts WHERE provider<>'apple' OR channel<>'ios';
ALTER TABLE mobile_oauth_attempts DROP COLUMN provider, DROP COLUMN channel;
ALTER TABLE mobile_oauth_attempts RENAME TO mobile_apple_attempts;
