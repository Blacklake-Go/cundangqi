LOCK TABLE user_sessions,admin_approval_requests IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM admin_approval_requests WHERE module='sessions' AND action='revoke')
 OR EXISTS (SELECT FROM user_sessions GROUP BY user_id,family_id HAVING count(*)>1) THEN
 RAISE EXCEPTION 'rollback refused: session family or approval history exists';
 END IF;
END $$;
DROP INDEX pending_session_revocation;
DROP INDEX session_family_history;
DROP INDEX current_session_family;
ALTER TABLE user_sessions DROP COLUMN family_id;
ALTER TABLE admin_approval_requests DROP CONSTRAINT admin_approval_requests_status_check;
ALTER TABLE admin_approval_requests ADD CONSTRAINT admin_approval_requests_status_check CHECK(status IN ('pending','approved','rejected'));
