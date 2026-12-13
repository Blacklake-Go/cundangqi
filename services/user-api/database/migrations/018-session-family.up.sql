ALTER TABLE user_sessions ADD COLUMN family_id uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX current_session_family ON user_sessions(user_id,family_id) WHERE revoked_at IS NULL;
CREATE INDEX session_family_history ON user_sessions(user_id,family_id,created_at DESC);
CREATE UNIQUE INDEX pending_session_revocation ON admin_approval_requests(resource_id)
 WHERE module='sessions' AND action='revoke' AND status='pending';
ALTER TABLE admin_approval_requests DROP CONSTRAINT admin_approval_requests_status_check;
ALTER TABLE admin_approval_requests ADD CONSTRAINT admin_approval_requests_status_check
 CHECK(status IN ('pending','approved','rejected') OR (module='sessions' AND action='revoke' AND status='expired'));
