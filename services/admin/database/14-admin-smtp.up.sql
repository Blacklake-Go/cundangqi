CREATE TABLE admin_smtp_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT true,
  host text NOT NULL CHECK (length(btrim(host)) BETWEEN 1 AND 253),
  port integer NOT NULL DEFAULT 465 CHECK (port BETWEEN 1 AND 65535),
  encryption text NOT NULL DEFAULT 'tls' CHECK (encryption IN ('tls', 'starttls', 'none')),
  username text NOT NULL CHECK (length(btrim(username)) BETWEEN 1 AND 254),
  encrypted_password text NOT NULL CHECK (length(btrim(encrypted_password)) > 0),
  from_email text NOT NULL CHECK (length(btrim(from_email)) BETWEEN 3 AND 254),
  from_name text NOT NULL DEFAULT '存档期' CHECK (length(btrim(from_name)) BETWEEN 1 AND 120),
  last_verified_at timestamptz,
  last_test_status text CHECK (last_test_status IS NULL OR last_test_status IN ('ok', 'error')),
  last_test_message text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES admin_users(id)
);
