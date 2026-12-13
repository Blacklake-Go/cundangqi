ALTER TABLE privacy_requests ADD COLUMN cooling_until timestamptz,
 ADD CONSTRAINT cooling_scope CHECK(cooling_until IS NULL OR (kind='deletion' AND status='approved'));
CREATE UNIQUE INDEX active_deletion_review ON admin_approval_requests(resource_id)
 WHERE module='privacy' AND action='deletion' AND status='pending';
CREATE TABLE deletion_evidence (
 request_id uuid NOT NULL REFERENCES privacy_requests,
 kind text NOT NULL CHECK(kind IN ('confirmation','contract_clearance')),
 evidence_ref text UNIQUE NOT NULL CHECK(length(btrim(evidence_ref)) BETWEEN 1 AND 200),
 verified_at timestamptz NOT NULL,
 valid_until timestamptz NOT NULL CHECK(valid_until>verified_at),
 PRIMARY KEY(request_id,kind,verified_at)
);
CREATE TRIGGER protect_deletion_evidence BEFORE UPDATE OR DELETE OR TRUNCATE ON deletion_evidence
 FOR EACH STATEMENT EXECUTE FUNCTION refuse_admin_history_change();
CREATE INDEX privacy_review_timeline ON admin_audit_events(resource_id,created_at DESC) WHERE module='privacy';
