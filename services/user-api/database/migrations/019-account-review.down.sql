LOCK TABLE admin_approval_requests IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM admin_approval_requests WHERE module='security' AND action IN ('disable','restore')) THEN
 RAISE EXCEPTION 'rollback refused: security review history exists';
 END IF;
END $$;
DROP INDEX account_security_events;
DROP INDEX one_pending_account_change;
