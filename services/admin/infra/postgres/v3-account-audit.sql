-- Apply as the reviewed V3 schema owner after native migration 019.
BEGIN;
SET LOCAL search_path = pg_catalog;
CREATE SCHEMA IF NOT EXISTS cdq_admin_account_audit;
REVOKE ALL ON SCHEMA cdq_admin_account_audit FROM PUBLIC, cdq_v3_admin_reader;
GRANT USAGE ON SCHEMA cdq_admin_account_audit TO cdq_v3_admin_reader;

CREATE OR REPLACE VIEW cdq_admin_account_audit.account_reviews WITH (security_barrier=true) AS
SELECT a.id,u.root_code::text AS root_id,a.action,a.status,a.created_at AS requested_at,
  'V3-'||right(a.requester_id::text,8) AS requester_ref,
  'V3-'||right(d.reviewer_id::text,8) AS reviewer_ref,
  d.created_at AS decided_at,execution.id AS event_id,execution.created_at AS executed_at,
  execution.before_status,execution.after_status
FROM public.admin_approval_requests a
JOIN public.users u ON u.id::text=a.resource_id
LEFT JOIN public.admin_approval_decisions d ON d.approval_id=a.id
  AND d.requester_id=a.requester_id AND d.reviewer_id<>a.requester_id AND d.decision=a.status
LEFT JOIN LATERAL (
  SELECT e.id,e.created_at,
    CASE WHEN b.before_diff->>'status'=CASE a.action WHEN 'disable' THEN 'active' ELSE 'disabled' END
      THEN b.before_diff->>'status' END AS before_status,
    b.after_diff->>'status' AS after_status
  FROM public.admin_audit_events b
  JOIN public.user_identity_events e ON e.request_id::text=b.request_id AND e.user_id=u.id
    AND e.event_type=CASE a.action WHEN 'disable' THEN 'account_disabled' ELSE 'account_restored' END
  WHERE a.status='approved' AND b.approval_id=a.id AND b.actor_admin_id=d.reviewer_id
    AND b.module='security' AND b.action='approved_'||a.action AND b.resource_type='user'
    AND b.resource_id=a.resource_id AND b.outcome='success'
    AND b.after_diff->>'status'=CASE a.action WHEN 'disable' THEN 'disabled' ELSE 'active' END
  ORDER BY e.created_at DESC,e.id DESC LIMIT 1
) execution ON true
WHERE a.module='security' AND a.action IN ('disable','restore')
  AND a.permission='security:disable' AND a.approve_permission='privacy:approve';

REVOKE ALL ON cdq_admin_account_audit.account_reviews FROM PUBLIC, cdq_v3_admin_reader;
GRANT SELECT ON cdq_admin_account_audit.account_reviews TO cdq_v3_admin_reader;
COMMIT;
