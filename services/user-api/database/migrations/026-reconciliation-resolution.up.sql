CREATE TABLE public.reconciliation_difference_resolutions (
  difference_id uuid PRIMARY KEY REFERENCES public.reconciliation_differences(id),
  approval_id uuid NOT NULL UNIQUE REFERENCES public.admin_approval_decisions(approval_id),
  settlement_version text NOT NULL CHECK (settlement_version ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable_difference_resolutions BEFORE UPDATE OR DELETE OR TRUNCATE
  ON public.reconciliation_difference_resolutions FOR EACH STATEMENT EXECUTE FUNCTION public.reject_change();

CREATE VIEW public.open_reconciliation_differences WITH (security_barrier=true) AS
SELECT d.* FROM (
  SELECT DISTINCT ON (user_id,payer_id,month,currency) *
  FROM public.reconciliation_differences
  ORDER BY user_id,payer_id,month,currency,created_at DESC,id DESC
) d
JOIN public.user_profiles p ON p.user_id=d.user_id
WHERE NOT EXISTS (SELECT FROM public.reconciliation_difference_resolutions r WHERE r.difference_id=d.id)
  AND EXISTS (SELECT FROM public.settlement_records s WHERE s.user_id=d.user_id AND s.currency=d.currency
    AND s.schedule_status<>'cancelled' AND coalesce(s.client_id,s.schedule_id)=d.payer_id
    AND s.start_at>=d.month::timestamp AT TIME ZONE p.timezone
    AND s.start_at<(d.month+interval '1 month') AT TIME ZONE p.timezone);

REVOKE ALL ON public.reconciliation_difference_resolutions,public.open_reconciliation_differences FROM PUBLIC;
