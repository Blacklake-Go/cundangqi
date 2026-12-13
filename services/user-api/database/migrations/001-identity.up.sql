-- Reserve each public suffix once, including retired accounts.
CREATE TABLE reserved_codes (
  code char(8) PRIMARY KEY CHECK (code::text ~ '^[A-Z0-9]{8}$')
);
CREATE FUNCTION reserve_code() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'user_channel_accounts' THEN
    IF EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND root_code=right(NEW.channel_account_code,8)) THEN
      RAISE EXCEPTION 'root cannot identify a channel' USING ERRCODE='23514', CONSTRAINT='channel_root_distinct';
    END IF;
  END IF;
  INSERT INTO reserved_codes VALUES (right(to_jsonb(NEW)->>TG_ARGV[0], 8));
  RETURN NEW;
END $$;
CREATE FUNCTION reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable record' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER codes_immutable BEFORE UPDATE OR DELETE ON reserved_codes FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  root_code char(8) UNIQUE NOT NULL CHECK (root_code::text ~ '^[A-Z0-9]{8}$'),
  credential_version bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','deleting','deleted')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER root_reserve AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION reserve_code('root_code');
CREATE TRIGGER root_permanent BEFORE UPDATE OF id,root_code ON users
  FOR EACH ROW WHEN (OLD.id <> NEW.id OR OLD.root_code <> NEW.root_code) EXECUTE FUNCTION reject_change();

CREATE TYPE account_channel AS ENUM ('wechat','ios','android','web');
CREATE TABLE user_channel_accounts (
  user_id uuid NOT NULL REFERENCES users,
  channel account_channel NOT NULL,
  channel_account_code text UNIQUE NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,channel),
  CHECK (channel_account_code ~ ('^' || CASE channel WHEN 'wechat' THEN 'wx' WHEN 'ios' THEN 'apple' ELSE channel::text END || '_[A-Z0-9]{8}$'))
);
CREATE TRIGGER channel_reserve AFTER INSERT ON user_channel_accounts FOR EACH ROW EXECUTE FUNCTION reserve_code('channel_account_code');
CREATE TRIGGER channel_permanent BEFORE UPDATE OR DELETE ON user_channel_accounts FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE TABLE user_identity_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  provider text NOT NULL CHECK (provider IN ('phone','wechat_openid','wechat_unionid','apple_subject','google_subject','qq_subject','douyin_subject','bilibili_subject')),
  subject_hash bytea NOT NULL CHECK (octet_length(subject_hash)=32),
  encrypted_subject bytea NOT NULL CHECK (octet_length(encrypted_subject)>=29),
  verified_at timestamptz NOT NULL,
  revoked_at timestamptz CHECK (revoked_at >= verified_at)
);
CREATE UNIQUE INDEX credential_subject ON user_identity_credentials(provider,subject_hash) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX user_provider ON user_identity_credentials(user_id,provider) WHERE revoked_at IS NULL;
CREATE FUNCTION protect_credential() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' OR OLD.revoked_at IS NOT NULL OR
     ROW(OLD.id,OLD.user_id,OLD.provider,OLD.subject_hash,OLD.verified_at)
     IS DISTINCT FROM ROW(NEW.id,NEW.user_id,NEW.provider,NEW.subject_hash,NEW.verified_at) THEN
    RAISE EXCEPTION 'immutable credential' USING ERRCODE='23514';
  END IF;
  IF NEW.revoked_at IS NOT NULL THEN
    -- A row lock alone does not invalidate an older REPEATABLE READ snapshot.
    UPDATE users SET credential_version=credential_version+1 WHERE id=OLD.user_id;
    IF NOT EXISTS (SELECT 1 FROM user_identity_credentials WHERE user_id=OLD.user_id AND revoked_at IS NULL AND id<>OLD.id) THEN
      RAISE EXCEPTION 'last login credential' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER keep_login BEFORE UPDATE OR DELETE ON user_identity_credentials FOR EACH ROW EXECUTE FUNCTION protect_credential();

CREATE TABLE user_installations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  channel account_channel NOT NULL,
  device_hash bytea NOT NULL CHECK(octet_length(device_hash)=32),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id,channel,device_hash), UNIQUE(id,user_id)
);
CREATE TABLE user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  installation_id uuid NOT NULL,
  token_hash bytea UNIQUE NOT NULL CHECK(octet_length(token_hash)=32),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK(expires_at>created_at),
  revoked_at timestamptz,
  FOREIGN KEY(installation_id,user_id) REFERENCES user_installations(id,user_id)
);
CREATE INDEX active_user_sessions ON user_sessions(user_id,expires_at) WHERE revoked_at IS NULL;

CREATE TABLE user_identity_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  event_type text NOT NULL CHECK(length(btrim(event_type))>0),
  request_id uuid NOT NULL DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX identity_timeline ON user_identity_events(user_id,created_at);
CREATE TRIGGER identity_append_only BEFORE UPDATE OR DELETE ON user_identity_events FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TRIGGER identity_no_truncate BEFORE TRUNCATE ON user_identity_events EXECUTE FUNCTION reject_change();
CREATE TABLE user_merge_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  target_user_id uuid NOT NULL REFERENCES users,
  status text NOT NULL CHECK(status IN ('pending','approved','rejected','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK(user_id<>target_user_id)
);
CREATE TABLE user_phone_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  phone_hash bytea NOT NULL CHECK(octet_length(phone_hash)=32),
  code_hash bytea NOT NULL CHECK(octet_length(code_hash)=32),
  attempts int NOT NULL DEFAULT 0 CHECK(attempts>=0),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK(expires_at>created_at),
  consumed_at timestamptz
);
CREATE INDEX verification_lookup ON user_phone_verifications(user_id,phone_hash,created_at);
