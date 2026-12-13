-- Candidate for the reviewed native V3 privacy schema after migration 020.
BEGIN;
SET LOCAL search_path = pg_catalog;
CREATE SCHEMA IF NOT EXISTS cdq_admin_privacy_audit;
REVOKE ALL ON SCHEMA cdq_admin_privacy_audit FROM PUBLIC, cdq_v3_admin_reader;
GRANT USAGE ON SCHEMA cdq_admin_privacy_audit TO cdq_v3_admin_reader;

CREATE OR REPLACE VIEW cdq_admin_privacy_audit.deletion_status WITH (security_barrier=true) AS
SELECT r.id AS request_id,
  CASE WHEN execution.executed_at IS NOT NULL THEN r.cooling_until END AS cooling_until,
  coalesce(evidence.confirmation,false) AS confirmation_recorded,
  coalesce(evidence.contracts,false) AS contract_clearance_recorded,
  EXISTS(SELECT FROM public.privacy_requests completed
    WHERE completed.user_id=r.user_id AND completed.kind='export' AND completed.status='completed'
      AND completed.updated_at<=r.created_at) AS export_completed_before_request
FROM public.privacy_requests r
LEFT JOIN LATERAL (
  SELECT e.created_at AS executed_at FROM public.admin_approval_requests a
  JOIN public.admin_approval_decisions d ON d.approval_id=a.id
    AND d.requester_id=a.requester_id AND d.reviewer_id<>a.requester_id AND d.decision='approved'
  JOIN public.admin_audit_events b ON b.approval_id=a.id AND b.actor_admin_id=d.reviewer_id
    AND b.resource_id=r.id::text AND b.module='privacy' AND b.action='approve'
    AND b.resource_type='deletion' AND b.outcome='success' AND b.after_diff->>'status'='approved'
  JOIN public.user_identity_events e ON e.request_id::text=b.request_id
    AND e.user_id=r.user_id AND e.event_type='deletion_cooling'
  WHERE a.resource_id=r.id::text AND a.module='privacy' AND a.action='deletion' AND a.status='approved'
    AND a.permission='privacy:approve' AND a.approve_permission='privacy:approve' AND r.status='approved'
    AND e.created_at>=r.created_at AND r.cooling_until>=e.created_at+interval '360 hours'
  ORDER BY e.created_at DESC,e.id DESC LIMIT 1
) execution ON true
LEFT JOIN LATERAL (
  SELECT bool_or(e.kind='confirmation') AS confirmation,bool_or(e.kind='contract_clearance') AS contracts
  FROM public.deletion_evidence e WHERE e.request_id=r.id AND e.verified_at>=r.created_at
    AND e.verified_at<=coalesce(execution.executed_at,now())
    AND e.valid_until>coalesce(execution.executed_at,now())
) evidence ON true
WHERE r.kind='deletion';

REVOKE ALL ON cdq_admin_privacy_audit.deletion_status FROM PUBLIC, cdq_v3_admin_reader;
GRANT SELECT ON cdq_admin_privacy_audit.deletion_status TO cdq_v3_admin_reader;
COMMIT;
