CREATE TABLE user_professional_profiles(
 user_id uuid PRIMARY KEY REFERENCES users,
 roles text[] NOT NULL DEFAULT '{}',
 CHECK(roles <@ ARRAY['streamer','host','actor','model','creator']::text[] AND array_position(roles,NULL) IS NULL),
 encrypted_contact bytea CHECK(octet_length(encrypted_contact)>=29),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE user_body_profiles(
 user_id uuid PRIMARY KEY REFERENCES users,
 encrypted_body bytea NOT NULL CHECK(octet_length(encrypted_body)>=29),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE user_privacy_preferences(
 user_id uuid PRIMARY KEY REFERENCES users,
 week_start smallint NOT NULL DEFAULT 0 CHECK(week_start IN (0,1)),
 schedule_status text NOT NULL DEFAULT 'pending' CHECK(schedule_status IN ('pending','confirmed','available')),
 date_display text NOT NULL DEFAULT 'YYYY-MM-DD' CHECK(date_display IN ('YYYY-MM-DD','MM月DD日','YYYY/MM/DD')),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE privacy_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users,
 kind text NOT NULL CHECK(kind IN ('export','deletion')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled','completed')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX open_privacy_request ON privacy_requests(user_id,kind) WHERE status IN ('pending','approved');
CREATE INDEX privacy_request_timeline ON privacy_requests(user_id,created_at DESC);
CREATE TABLE profile_audit_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users,request_id uuid NOT NULL,
 action text NOT NULL CHECK(length(action)>0),created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable_profile_audit BEFORE UPDATE OR DELETE OR TRUNCATE ON profile_audit_events FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
ALTER TABLE user_profiles DROP CONSTRAINT user_profiles_profession_check;
ALTER TABLE user_profiles ADD CONSTRAINT user_profiles_profession_check CHECK(profession IN ('streamer','actor','model','creator','host'));
