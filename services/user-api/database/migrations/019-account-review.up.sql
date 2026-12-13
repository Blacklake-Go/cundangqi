CREATE UNIQUE INDEX one_pending_account_change ON admin_approval_requests(resource_id)
 WHERE module='security' AND action IN ('disable','restore') AND status='pending';
CREATE INDEX account_security_events ON user_identity_events(created_at DESC)
 WHERE event_type IN ('inactive_login_denied','phone_bind_conflict','admin_session_revoked','account_disabled','account_restored');
