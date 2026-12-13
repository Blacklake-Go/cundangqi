LOCK TABLE user_professional_profiles,user_body_profiles,user_privacy_preferences,privacy_requests,profile_audit_events IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM user_professional_profiles) OR EXISTS(SELECT FROM user_body_profiles) OR EXISTS(SELECT FROM user_privacy_preferences)
 OR EXISTS(SELECT FROM privacy_requests) OR EXISTS(SELECT FROM profile_audit_events) THEN
 RAISE EXCEPTION 'rollback refused: nonempty profile data';
 END IF;
END $$;
DROP TABLE user_professional_profiles,user_body_profiles,user_privacy_preferences,privacy_requests,profile_audit_events;
ALTER TABLE user_profiles DROP CONSTRAINT user_profiles_profession_check;
ALTER TABLE user_profiles ADD CONSTRAINT user_profiles_profession_check CHECK(profession IN ('streamer','actor','model','creator'));
