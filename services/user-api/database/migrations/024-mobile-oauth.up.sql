-- Keep one short-lived store. Legacy Apple callers only see their own attempts.
ALTER TABLE mobile_apple_attempts RENAME TO mobile_oauth_attempts;
ALTER TABLE mobile_oauth_attempts
 ADD COLUMN provider text NOT NULL DEFAULT 'apple' CHECK(provider IN ('apple','google')),
 ADD COLUMN channel account_channel NOT NULL DEFAULT 'ios' CHECK(channel IN ('ios','android'));
CREATE VIEW mobile_apple_attempts AS
 SELECT state,nonce_hash,installation_hash,client_id,terms,privacy,created_at,expires_at,claimed_at,
        existing_id,ticket_hash,subject_hash,encrypted_subject
 FROM mobile_oauth_attempts WHERE provider='apple' AND channel='ios' WITH LOCAL CHECK OPTION;
