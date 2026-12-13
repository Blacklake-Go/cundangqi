ALTER TABLE admin_password_resets
 ADD COLUMN delivery_id uuid UNIQUE,
 ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
 ADD COLUMN next_attempt timestamptz,
 ADD COLUMN delivered_at timestamptz;
