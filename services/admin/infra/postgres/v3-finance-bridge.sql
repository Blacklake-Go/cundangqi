-- Apply once to V3 after 009-ledger. Precreate the dedicated operator LOGIN and executor NOLOGIN.
BEGIN;
DO $validate$
BEGIN
  IF (SELECT count(*) FROM pg_roles r WHERE r.rolname IN ('cdq_v3_finance_executor','cdq_v3_finance_operator')
    AND r.rolcanlogin=(r.rolname='cdq_v3_finance_operator')
    AND NOT (r.rolsuper OR r.rolreplication OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls)
    AND NOT EXISTS (SELECT FROM pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid)) <> 2 THEN
    RAISE EXCEPTION 'Finance bridge roles must be dedicated and have no role memberships';
  END IF;
END
$validate$;

CREATE SCHEMA cdq_admin_finance;
REVOKE ALL ON SCHEMA cdq_admin_finance FROM PUBLIC;
GRANT USAGE ON SCHEMA cdq_admin_finance TO cdq_v3_admin_reader, cdq_v3_finance_operator;
GRANT USAGE, CREATE ON SCHEMA cdq_admin_finance TO cdq_v3_finance_executor;
GRANT USAGE ON SCHEMA public TO cdq_v3_finance_executor;
CREATE TABLE cdq_admin_finance.source (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  source_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
);
INSERT INTO cdq_admin_finance.source DEFAULT VALUES;
CREATE TABLE cdq_admin_finance.actors (
  admin_id uuid PRIMARY KEY,
  v3_admin_id uuid NOT NULL UNIQUE REFERENCES public.admin_users
);
CREATE TABLE cdq_admin_finance.decisions (
  approval_id uuid PRIMARY KEY,
  intent jsonb NOT NULL,
  receipt jsonb NOT NULL
);
GRANT SELECT (source_id) ON cdq_admin_finance.source TO cdq_v3_admin_reader, cdq_v3_finance_operator, cdq_v3_finance_executor;
GRANT SELECT ON cdq_admin_finance.actors TO cdq_v3_finance_executor;
GRANT SELECT,INSERT ON cdq_admin_finance.decisions TO cdq_v3_finance_executor;
GRANT SELECT (id,status) ON public.admin_users TO cdq_v3_finance_executor;
GRANT SELECT (admin_id,role) ON public.admin_user_roles TO cdq_v3_finance_executor;
GRANT SELECT (role,permission) ON public.admin_role_permissions TO cdq_v3_finance_executor;
GRANT SELECT (id,user_id) ON public.schedules TO cdq_v3_finance_executor;
GRANT SELECT (schedule_id,user_id,schedule_status,currency,receivable,received,approved_adjustment,outstanding,pending_adjustments)
 ON public.settlement_records TO cdq_v3_finance_executor;
GRANT SELECT (id,user_id,schedule_id,kind,payment_id,reversal_id) ON public.ledger_entries TO cdq_v3_finance_executor;
GRANT SELECT (id,user_id,schedule_id,currency) ON public.financial_adjustments TO cdq_v3_finance_executor;
GRANT SELECT (adjustment_id,approval_id) ON public.financial_adjustment_decisions TO cdq_v3_finance_executor;
GRANT SELECT (id,module,action,resource_id,status) ON public.admin_approval_requests TO cdq_v3_finance_executor;
GRANT SELECT (approval_id,decision) ON public.admin_approval_decisions TO cdq_v3_finance_executor;
GRANT INSERT ON public.financial_adjustments,public.financial_adjustment_decisions,public.financial_audit_events,
 public.admin_approval_requests,public.admin_approval_decisions TO cdq_v3_finance_executor;

CREATE FUNCTION cdq_admin_finance.actor(p_admin uuid,p_permission text) RETURNS uuid
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT m.v3_admin_id FROM cdq_admin_finance.actors m
 JOIN public.admin_users a ON (a.id,a.status)=(m.v3_admin_id,'active')
 WHERE m.admin_id=p_admin AND EXISTS (
  SELECT FROM public.admin_user_roles r JOIN public.admin_role_permissions p USING(role)
  WHERE r.admin_id=a.id AND r.role IN ('role_super_admin','role_finance_auditor') AND p.permission=p_permission
 )
$sql$;

CREATE FUNCTION cdq_admin_finance.snapshot(p_schedule uuid) RETURNS jsonb
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT jsonb_build_object('currency',b.currency,'outstanding',b.outstanding::text,
 'version',encode(sha256(convert_to(jsonb_build_array(
   b.user_id,b.currency,b.schedule_status,b.receivable::text,b.received::text,b.approved_adjustment::text,
   (SELECT jsonb_agg(jsonb_build_array(l.id,l.reversal_id) ORDER BY l.id)
    FROM public.ledger_entries l WHERE (l.user_id,l.schedule_id)=(b.user_id,b.schedule_id)
    AND l.payment_id IS NOT NULL AND l.kind='income'),
   (SELECT jsonb_agg(jsonb_build_array(a.id,d.approval_id) ORDER BY a.id)
    FROM public.financial_adjustments a LEFT JOIN public.financial_adjustment_decisions d ON d.adjustment_id=a.id
    WHERE (a.user_id,a.schedule_id,a.currency)=(b.user_id,b.schedule_id,b.currency))
 )::text,'UTF8')),'hex'))
 FROM public.settlement_records b WHERE b.schedule_id=p_schedule AND b.schedule_status<>'cancelled' AND b.outstanding IS NOT NULL
$sql$;

CREATE FUNCTION cdq_admin_finance.preview(p_source uuid,p_admin uuid,p_schedule uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE result jsonb;
BEGIN
 IF NOT EXISTS (SELECT FROM cdq_admin_finance.source WHERE source_id=p_source) THEN
   RAISE EXCEPTION 'Finance source has changed' USING ERRCODE='22023';
 END IF;
 IF cdq_admin_finance.actor(p_admin,'finance:edit') IS NULL THEN
   RAISE EXCEPTION 'Unbound finance applicant' USING ERRCODE='42501';
 END IF;
 result := cdq_admin_finance.snapshot(p_schedule);
 IF result IS NULL THEN RAISE EXCEPTION 'Settlement is unavailable' USING ERRCODE='P0002'; END IF;
 RETURN result;
END
$sql$;

CREATE FUNCTION cdq_admin_finance.decide(
 p_source uuid,p_approval uuid,p_requester uuid,p_reviewer uuid,p_schedule uuid,
 p_decision text,p_reason text,p_amount numeric,p_currency text,p_version text,p_request uuid
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE STRICT SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $sql$
DECLARE
 prior cdq_admin_finance.decisions%ROWTYPE;
 intent jsonb;
 result jsonb;
 state jsonb;
 applicant uuid;
 reviewer uuid;
 owner_id uuid;
 adjustment_id uuid;
 remaining numeric;
BEGIN
 -- The existing V3 approval trigger resolves its native tables by search path.
 IF EXISTS (SELECT FROM pg_catalog.pg_namespace n,
   pg_catalog.aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) p
   WHERE n.nspname='public' AND p.privilege_type='CREATE' AND p.grantee<>n.nspowner) THEN
   RAISE EXCEPTION 'Public schema must be owned by V3 migrations' USING ERRCODE='22023';
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' OR
   NOT EXISTS (SELECT FROM cdq_admin_finance.source WHERE source_id=p_source) THEN
   RAISE EXCEPTION 'Finance source is unavailable' USING ERRCODE='22023';
 END IF;
 IF p_requester=p_reviewer OR p_decision NOT IN ('approved','rejected') OR
   p_reason NOT IN ('tax','commission','overtime') OR p_currency NOT IN ('CNY','USD','HKD') OR
   p_amount<=0 OR p_amount>9999999999999999.99 OR p_amount<>round(p_amount,2) OR p_version !~ '^[a-f0-9]{64}$' THEN
   RAISE EXCEPTION 'Invalid finance command' USING ERRCODE='22023';
 END IF;
 intent := jsonb_build_array(p_requester,p_reviewer,p_schedule,p_decision,p_reason,p_amount,p_currency,p_version);
 PERFORM pg_advisory_xact_lock(10622409,hashtext(p_approval::text));
 SELECT * INTO prior FROM cdq_admin_finance.decisions WHERE approval_id=p_approval;
 IF FOUND THEN
   IF prior.intent<>intent THEN RAISE EXCEPTION 'Conflicting finance decision' USING ERRCODE='23505'; END IF;
   RETURN prior.receipt;
 END IF;
 applicant := cdq_admin_finance.actor(p_requester,'finance:edit');
 reviewer := cdq_admin_finance.actor(p_reviewer,'finance:approve');
 IF applicant IS NULL OR reviewer IS NULL OR applicant=reviewer THEN
   RAISE EXCEPTION 'Independent V3 finance actors are required' USING ERRCODE='42501';
 END IF;
 result := jsonb_build_object('decision',p_decision,'v3_request_id',p_request);
 IF p_decision='approved' THEN
   SELECT user_id INTO owner_id FROM public.schedules WHERE id=p_schedule;
   IF owner_id IS NULL THEN RAISE EXCEPTION 'Missing settlement' USING ERRCODE='P0002'; END IF;
   -- V3 accounting, reversals, and schedule edits share this transaction lock.
   PERFORM pg_advisory_xact_lock(hashtextextended(owner_id::text,23));
   state := cdq_admin_finance.snapshot(p_schedule);
   IF state IS NULL OR state->>'version'<>p_version OR state->>'currency'<>p_currency THEN
     RAISE EXCEPTION 'Settlement has changed' USING ERRCODE='40001';
   END IF;
   remaining := (state->>'outstanding')::numeric + CASE WHEN p_reason='overtime' THEN p_amount ELSE -p_amount END;
   IF remaining<0 THEN RAISE EXCEPTION 'Negative outstanding' USING ERRCODE='22003'; END IF;

   adjustment_id := gen_random_uuid();
   INSERT INTO public.financial_adjustments(id,user_id,schedule_id,reason,amount,currency)
     VALUES(adjustment_id,owner_id,p_schedule,p_reason,p_amount,p_currency);
   INSERT INTO public.admin_approval_requests(id,requester_id,module,action,resource_id,reason,
     permission,approve_permission,payload,status,idempotency_key)
     VALUES(p_approval,applicant,'finance','adjustment',adjustment_id::text,'Admin 结算调整',
     'finance:edit','finance:approve',jsonb_build_object('schedule_id',p_schedule,'version',p_version,
     'amount',p_amount::text,'currency',p_currency,'reason',p_reason),'approved','admin-finance:'||p_approval::text);
   INSERT INTO public.admin_approval_decisions(approval_id,requester_id,reviewer_id,decision,reason)
     VALUES(p_approval,applicant,reviewer,'approved','经 Admin 双人复核');
   INSERT INTO public.financial_adjustment_decisions(adjustment_id,approval_id)
     VALUES(adjustment_id,p_approval);
   INSERT INTO public.financial_audit_events(user_id,entity_id,action,request_id)
     VALUES(owner_id,adjustment_id,'adjustment.approved',p_request);
   result := result || jsonb_build_object('adjustment_id',adjustment_id,'outstanding',remaining::text);
 END IF;
 INSERT INTO cdq_admin_finance.decisions(approval_id,intent,receipt) VALUES(p_approval,intent,result);
 RETURN result;
END
$sql$;

ALTER FUNCTION cdq_admin_finance.actor(uuid,text) OWNER TO cdq_v3_finance_executor;
ALTER FUNCTION cdq_admin_finance.snapshot(uuid) OWNER TO cdq_v3_finance_executor;
ALTER FUNCTION cdq_admin_finance.preview(uuid,uuid,uuid) OWNER TO cdq_v3_finance_executor;
ALTER FUNCTION cdq_admin_finance.decide(uuid,uuid,uuid,uuid,uuid,text,text,numeric,text,text,uuid) OWNER TO cdq_v3_finance_executor;
REVOKE CREATE ON SCHEMA cdq_admin_finance FROM cdq_v3_finance_executor;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cdq_admin_finance FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cdq_admin_finance.preview(uuid,uuid,uuid),
 cdq_admin_finance.decide(uuid,uuid,uuid,uuid,uuid,text,text,numeric,text,text,uuid) TO cdq_v3_finance_operator;
COMMIT;
