-- Extend the existing user, session and settlement records in place.
ALTER TABLE users
  ALTER COLUMN wechat_openid DROP NOT NULL,
  ADD COLUMN root_code varchar(8) UNIQUE CHECK (root_code ~ '^[A-Z0-9]{8}$'),
  ADD COLUMN canonical_user_id uuid REFERENCES users(id) CHECK (canonical_user_id <> id),
  ADD COLUMN first_registered_channel text NOT NULL DEFAULT 'wechat_miniprogram'
    CHECK (first_registered_channel IN ('wechat_miniprogram','ios','android','web')),
  ADD COLUMN delete_after timestamptz;

-- Ignore the UUID version/variant bytes and reject the biased tail of each byte.
CREATE FUNCTION new_account_suffix() RETURNS text LANGUAGE plpgsql VOLATILE AS $$
DECLARE b bytea; n int; code text := '';
BEGIN
  LOOP
    b := uuid_send(gen_random_uuid());
    FOR i IN 0..15 LOOP
      IF i IN (6,8) THEN CONTINUE; END IF;
      n := get_byte(b,i);
      IF n < 252 THEN
        code := code || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', n % 36 + 1, 1);
        IF length(code) = 8 THEN RETURN code; END IF;
      END IF;
    END LOOP;
  END LOOP;
END $$;

CREATE FUNCTION issue_root_code() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.root_code IS NOT NULL THEN
    IF NEW.root_code IS DISTINCT FROM OLD.root_code THEN RAISE EXCEPTION 'immutable root code'; END IF;
  ELSE
    LOOP
      NEW.root_code := new_account_suffix();
      PERFORM pg_advisory_xact_lock(1020,hashtext(NEW.root_code));
      EXIT WHEN NOT EXISTS(SELECT FROM users WHERE root_code=NEW.root_code);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER issue_root BEFORE INSERT OR UPDATE OF root_code ON users FOR EACH ROW EXECUTE FUNCTION issue_root_code();
UPDATE users SET root_code=NULL WHERE root_code IS NULL;
ALTER TABLE users ALTER COLUMN root_code SET NOT NULL;

CREATE TABLE user_channel_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  channel_code text NOT NULL CHECK (channel_code IN ('wechat_miniprogram','ios','android','web')),
  channel_account_code text NOT NULL UNIQUE,
  app_key text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','unlinked','revoked','disabled')),
  first_registered_at timestamptz NOT NULL DEFAULT now(), last_login_at timestamptz,
  UNIQUE (user_id,channel_code,app_key), UNIQUE (id,user_id)
);
CREATE FUNCTION issue_channel_code() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prefix text; suffix text;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF (OLD.user_id,OLD.channel_code,OLD.channel_account_code,OLD.app_key) IS DISTINCT FROM
       (NEW.user_id,NEW.channel_code,NEW.channel_account_code,NEW.app_key) THEN RAISE EXCEPTION 'immutable channel'; END IF;
    RETURN NEW;
  END IF;
  prefix := CASE NEW.channel_code WHEN 'wechat_miniprogram' THEN 'wx_' WHEN 'ios' THEN 'apple_' ELSE NEW.channel_code || '_' END;
  LOOP
    suffix := new_account_suffix();
    NEW.channel_account_code := prefix || suffix;
    PERFORM pg_advisory_xact_lock(1021,hashtext(NEW.channel_account_code));
    EXIT WHEN NOT EXISTS (SELECT FROM users WHERE id=NEW.user_id AND root_code=suffix)
      AND NOT EXISTS (SELECT FROM user_channel_accounts WHERE channel_account_code=NEW.channel_account_code);
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER issue_channel BEFORE INSERT OR UPDATE ON user_channel_accounts FOR EACH ROW EXECUTE FUNCTION issue_channel_code();

CREATE FUNCTION first_channel_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO user_channel_accounts (user_id,channel_code,app_key,first_registered_at)
  VALUES (NEW.id,NEW.first_registered_channel,NEW.first_registered_channel,NEW.created_at);
  RETURN NEW;
END $$;
CREATE TRIGGER create_first_channel AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION first_channel_account();
INSERT INTO user_channel_accounts (user_id,channel_code,app_key,first_registered_at)
SELECT id,first_registered_channel,first_registered_channel,created_at FROM users;

-- Provider identifiers are encrypted at source, lookup hashes are keyed HMACs.
CREATE TABLE user_identity_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users,
  provider text NOT NULL CHECK (provider IN ('phone','wechat','apple','google')),
  identifier_encrypted bytea NOT NULL, identifier_lookup_hash bytea NOT NULL CHECK(octet_length(identifier_lookup_hash)=32),
  status text NOT NULL CHECK(status IN ('pending_verification','verified','revoked','conflict','failed')),
  verified_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), last_used_at timestamptz, revoked_at timestamptz,
  CHECK(status<>'verified' OR (verified_at IS NOT NULL AND revoked_at IS NULL))
);
CREATE UNIQUE INDEX active_identity ON user_identity_credentials(provider,identifier_lookup_hash) WHERE status='verified';
CREATE INDEX credentials_owner ON user_identity_credentials(user_id);
CREATE TABLE user_installations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, channel_account_id uuid NOT NULL,
  installation_id_hash text NOT NULL, os_name text, app_version text,
  first_seen_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz,
  FOREIGN KEY(channel_account_id,user_id) REFERENCES user_channel_accounts(id,user_id),
  UNIQUE(channel_account_id,installation_id_hash), UNIQUE(id,channel_account_id,user_id)
);
ALTER TABLE refresh_tokens
  ADD COLUMN channel_account_id uuid,
  ADD COLUMN installation_id uuid,
  ADD COLUMN last_seen_at timestamptz,
  ADD CHECK(installation_id IS NULL OR channel_account_id IS NOT NULL),
  ADD FOREIGN KEY(channel_account_id,user_id) REFERENCES user_channel_accounts(id,user_id),
  ADD FOREIGN KEY(installation_id,channel_account_id,user_id) REFERENCES user_installations(id,channel_account_id,user_id);
CREATE INDEX refresh_owner ON refresh_tokens(user_id,created_at DESC);
CREATE INDEX refresh_activity ON refresh_tokens(created_at,user_id);
UPDATE refresh_tokens r SET channel_account_id=c.id FROM user_channel_accounts c WHERE c.user_id=r.user_id;
UPDATE user_channel_accounts c SET last_login_at=(SELECT max(created_at) FROM refresh_tokens WHERE channel_account_id=c.id);
CREATE FUNCTION record_login_channel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Legacy WeChat issues refresh tokens without an explicit channel.
  IF NEW.channel_account_id IS NULL THEN
    SELECT id INTO NEW.channel_account_id FROM user_channel_accounts
      WHERE user_id=NEW.user_id AND channel_code='wechat_miniprogram' AND app_key='wechat_miniprogram';
  END IF;
  UPDATE user_channel_accounts SET last_login_at=greatest(last_login_at,NEW.created_at)
    WHERE id=NEW.channel_account_id AND user_id=NEW.user_id AND status='active';
  IF NOT FOUND THEN RAISE EXCEPTION 'channel unavailable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER refresh_channel BEFORE INSERT ON refresh_tokens FOR EACH ROW EXECUTE FUNCTION record_login_channel();

CREATE TABLE support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES users, title text NOT NULL,
  status text NOT NULL DEFAULT 'open', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE user_security_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users, event_type text NOT NULL,
  severity text NOT NULL CHECK(severity IN ('low','medium','high','critical')),
  created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz, resolved_by uuid REFERENCES admin_users
);
CREATE TABLE user_data_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users,
  kind text NOT NULL CHECK(kind IN ('access','correction','export','deletion','consultation')),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','assigned','cooldown','cancelled','completed','rejected')),
  assigned_to uuid REFERENCES admin_users, verified_at timestamptz, confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX requests_owner ON user_data_requests(user_id,created_at DESC);
CREATE TABLE user_merge_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source_user_id uuid NOT NULL REFERENCES users,
  target_user_id uuid NOT NULL REFERENCES users CHECK(target_user_id<>source_user_id),
  source_verified_at timestamptz, target_verified_at timestamptz, confirmed_at timestamptz,
  merge_snapshot jsonb, created_at timestamptz NOT NULL DEFAULT now(), merged_at timestamptz,
  approval_id uuid UNIQUE REFERENCES admin_approval_requests
);
CREATE TABLE admin_sensitive_access_grants (
  approval_id uuid PRIMARY KEY REFERENCES admin_approval_requests,
  admin_id uuid NOT NULL REFERENCES admin_users, user_id uuid NOT NULL REFERENCES users,
  ticket_id uuid NOT NULL REFERENCES support_tickets,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes', used_at timestamptz
);
CREATE TABLE admin_export_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid NOT NULL REFERENCES admin_users,
  approval_id uuid NOT NULL UNIQUE REFERENCES admin_approval_requests,
  user_ids uuid[] NOT NULL CHECK(cardinality(user_ids) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE admin_export_download_grants (
  job_id uuid PRIMARY KEY REFERENCES admin_export_jobs, expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
  used_at timestamptz, revoked_at timestamptz
);

CREATE FUNCTION protect_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable ledger or audit record';
END $$;
CREATE TRIGGER lock_transactions BEFORE UPDATE OR DELETE OR TRUNCATE ON transactions FOR EACH STATEMENT EXECUTE FUNCTION protect_ledger();
CREATE TRIGGER lock_payments BEFORE UPDATE OR DELETE OR TRUNCATE ON payment_records FOR EACH STATEMENT EXECUTE FUNCTION protect_ledger();
CREATE TRIGGER lock_audit BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION protect_ledger();
CREATE TRIGGER lock_reconciliation_audit BEFORE UPDATE OR DELETE OR TRUNCATE ON reconciliation_audit_logs FOR EACH STATEMENT EXECUTE FUNCTION protect_ledger();
CREATE TRIGGER lock_statements BEFORE UPDATE OF immutable_snapshot,snapshot_version,period_start,period_end,currency,user_id,payer_id,receivable_total,received_total,approved_adjustment_total,outstanding_total OR DELETE OR TRUNCATE ON reconciliation_statements FOR EACH STATEMENT EXECUTE FUNCTION protect_ledger();
CREATE TRIGGER lock_items BEFORE UPDATE OR DELETE OR TRUNCATE ON reconciliation_items FOR EACH STATEMENT EXECUTE FUNCTION protect_ledger();
CREATE TABLE settlement_adjustments (
  approval_id uuid PRIMARY KEY REFERENCES admin_approval_requests, settlement_id uuid NOT NULL REFERENCES settlements,
  amount numeric(18,2) NOT NULL CHECK(amount>0), direction text NOT NULL CHECK(direction IN ('deduction','addition')),
  currency char(3) NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER lock_adjustments BEFORE UPDATE OR DELETE OR TRUNCATE ON settlement_adjustments FOR EACH STATEMENT EXECUTE FUNCTION protect_ledger();
