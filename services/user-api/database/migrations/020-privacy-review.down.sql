LOCK TABLE privacy_requests,deletion_evidence,admin_approval_requests IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM deletion_evidence) OR EXISTS(SELECT FROM privacy_requests WHERE cooling_until IS NOT NULL)
 OR EXISTS(SELECT FROM admin_approval_requests WHERE module='privacy' AND action='deletion') THEN
 RAISE EXCEPTION 'rollback refused: privacy review history exists';
 END IF;
END $$;
DROP INDEX privacy_review_timeline;
DROP TABLE deletion_evidence;
DROP INDEX active_deletion_review;
ALTER TABLE privacy_requests DROP COLUMN cooling_until;
