-- Read projection for the V3 011 reconciliation schema.
BEGIN;
SET LOCAL search_path = pg_catalog;
CREATE SCHEMA IF NOT EXISTS cdq_admin_reconciliation;
REVOKE ALL ON SCHEMA cdq_admin_reconciliation FROM PUBLIC, cdq_v3_admin_reader;
GRANT USAGE ON SCHEMA cdq_admin_reconciliation TO cdq_v3_admin_reader;

DO $source$
BEGIN
  IF to_regclass('public.open_reconciliation_differences') IS NULL THEN
    CREATE OR REPLACE VIEW cdq_admin_reconciliation.difference_source WITH (security_barrier=true) AS
    SELECT DISTINCT ON (user_id,payer_id,month,currency) id,user_id,payer_id,month,currency,reason,actual,created_at
    FROM public.reconciliation_differences
    ORDER BY user_id,payer_id,month,currency,created_at DESC,id DESC;
  ELSE
    CREATE OR REPLACE VIEW cdq_admin_reconciliation.difference_source WITH (security_barrier=true) AS
    SELECT id,user_id,payer_id,month,currency,reason,actual,created_at FROM public.open_reconciliation_differences;
  END IF;
END
$source$;
REVOKE ALL ON cdq_admin_reconciliation.difference_source FROM PUBLIC, cdq_v3_admin_reader;

CREATE OR REPLACE VIEW cdq_admin_reconciliation.active_differences WITH (security_barrier=true) AS
SELECT d.id,u.root_code::text AS root_id,d.payer_id,d.month,d.currency,d.reason,d.actual,d.created_at,
  live.payer_name,live.schedule_ids,live.entry_count,live.receivable,live.received,
  live.outstanding,live.adjusted,d.actual-live.receivable AS variance,live.has_pending_adjustment
FROM cdq_admin_reconciliation.difference_source d
JOIN public.users u ON u.id=d.user_id
JOIN public.user_profiles p ON p.user_id=d.user_id
JOIN LATERAL (
  SELECT max(coalesce(s.client_name,s.title)) AS payer_name,
    array_agg(s.schedule_id ORDER BY s.schedule_id) AS schedule_ids,count(*)::int AS entry_count,
    CASE WHEN count(*)=count(s.receivable) THEN sum(s.receivable) END AS receivable,
    sum(s.received) AS received,CASE WHEN count(*)=count(s.outstanding) THEN sum(s.outstanding) END AS outstanding,
    sum(s.approved_adjustment) AS adjusted,bool_or(s.pending_adjustments>0) AS has_pending_adjustment
  FROM public.settlement_records s
  WHERE s.user_id=d.user_id AND s.currency=d.currency AND s.schedule_status<>'cancelled'
    AND coalesce(s.client_id,s.schedule_id)=d.payer_id
    AND s.start_at>=d.month::timestamp AT TIME ZONE p.timezone
    AND s.start_at<(d.month+interval '1 month') AT TIME ZONE p.timezone
) live ON live.entry_count>0;

REVOKE ALL ON cdq_admin_reconciliation.active_differences FROM PUBLIC, cdq_v3_admin_reader;
GRANT SELECT ON cdq_admin_reconciliation.active_differences TO cdq_v3_admin_reader;
COMMIT;
