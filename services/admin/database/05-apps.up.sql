CREATE TABLE platform_apps (
 id text PRIMARY KEY CHECK (id IN ('mini_program','web','ios','android','admin')),
 name text NOT NULL,minimum_version text,current_version text
);
INSERT INTO platform_apps (id,name) VALUES ('mini_program','微信小程序'),('web','Web'),('ios','iOS'),('android','Android'),('admin','Admin');
CREATE TABLE app_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), app_id text NOT NULL REFERENCES platform_apps, version text NOT NULL,
 notes text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(app_id,version)
);
CREATE TABLE app_releases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),version_id uuid NOT NULL REFERENCES app_versions,
 action text NOT NULL CHECK(action IN ('release','rollback')), previous_version text, approval_id uuid UNIQUE NOT NULL REFERENCES admin_approval_requests,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER lock_release BEFORE UPDATE OR DELETE ON app_releases FOR EACH ROW EXECUTE FUNCTION protect_ledger();
CREATE TABLE feature_flags (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),app_id text NOT NULL REFERENCES platform_apps,
 key text NOT NULL,env text NOT NULL CHECK(env IN ('DEV','STAGING','PROD')),UNIQUE(app_id,key,env)
);
CREATE TABLE feature_flag_rules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),flag_id uuid NOT NULL REFERENCES feature_flags, percentage int NOT NULL CHECK(percentage BETWEEN 0 AND 100),
 whitelist uuid[] NOT NULL, approval_id uuid NOT NULL UNIQUE REFERENCES admin_approval_requests, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX flag_latest ON feature_flag_rules(flag_id,created_at DESC);
CREATE TABLE maintenance_windows (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),app_id text NOT NULL REFERENCES platform_apps,
 env text NOT NULL CHECK(env IN ('DEV','STAGING','PROD')),notice text NOT NULL, active boolean NOT NULL,
 approval_id uuid NOT NULL UNIQUE REFERENCES admin_approval_requests, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX maintenance_latest ON maintenance_windows(app_id,env,created_at DESC);
