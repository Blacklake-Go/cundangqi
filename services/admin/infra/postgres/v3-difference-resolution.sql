-- Requires native 021, the reconciliation projection, and the finance bridge.
BEGIN;
GRANT CREATE ON SCHEMA cdq_admin_finance TO cdq_v3_finance_executor;
GRANT USAGE ON SCHEMA cdq_admin_reconciliation TO cdq_v3_finance_executor;
GRANT SELECT ON cdq_admin_reconciliation.active_differences TO cdq_v3_finance_executor;
GRANT SELECT (id,user_id) ON public.reconciliation_differences TO cdq_v3_finance_executor;
GRANT INSERT ON public.reconciliation_difference_resolutions TO cdq_v3_finance_executor;

CREATE OR REPLACE VIEW cdq_admin_reconciliation.difference_source WITH (security_barrier=true) AS
SELECT id,user_id,payer_id,month,currency,reason,actual,created_at FROM public.open_reconciliation_differences;

CREATE OR REPLACE FUNCTION cdq_admin_finance.difference_state(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE STRICT SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE d record;
BEGIN
 SELECT * INTO d FROM cdq_admin_reconciliation.active_differences WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Difference is no longer active' USING ERRCODE='P0002'; END IF;
 IF d.receivable IS NULL OR d.outstanding IS DISTINCT FROM 0::numeric OR d.has_pending_adjustment
   OR d.actual IS DISTINCT FROM d.received THEN
   RAISE EXCEPTION 'Reported amount and settled receipts must agree' USING ERRCODE='PZ003';
 END IF;
 RETURN jsonb_build_object('currency',d.currency,'actual',d.actual::text,'received',d.received::text,
   'version',encode(sha256(convert_to(jsonb_build_array(d.id,d.schedule_ids,d.actual::text,
     (SELECT jsonb_agg(cdq_admin_finance.snapshot(id) ORDER BY id) FROM unnest(d.schedule_ids) id)
   )::text,'UTF8')),'hex'));
END
$sql$;

CREATE OR REPLACE FUNCTION cdq_admin_finance.difference_preview(p_source uuid,p_admin uuid,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
BEGIN
 IF NOT EXISTS(SELECT FROM cdq_admin_finance.source WHERE source_id=p_source) THEN
   RAISE EXCEPTION 'Finance source is unavailable' USING ERRCODE='22023';
 END IF;
 IF cdq_admin_finance.actor(p_admin,'finance:edit') IS NULL THEN
   RAISE EXCEPTION 'Unbound finance applicant' USING ERRCODE='42501';
 END IF;
 RETURN cdq_admin_finance.difference_state(p_id);
END
$sql$;

CREATE OR REPLACE FUNCTION cdq_admin_finance.difference_decide(
 p_source uuid,p_approval uuid,p_applicant uuid,p_reviewer uuid,p_id uuid,p_version text,p_decision text,p_request uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE prior cdq_admin_finance.decisions%ROWTYPE;
  intent jsonb; result jsonb; applicant uuid; reviewer uuid; account uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' OR NOT EXISTS (
   SELECT FROM cdq_admin_finance.source WHERE source_id=p_source
 ) OR p_decision NOT IN ('approved','rejected') OR p_version !~ '^[a-f0-9]{64}$' THEN
   RAISE EXCEPTION 'Invalid resolution scope' USING ERRCODE='22023';
 END IF;
 applicant := cdq_admin_finance.actor(p_applicant,'finance:edit');
 reviewer := cdq_admin_finance.actor(p_reviewer,'finance:approve');
 IF applicant IS NULL OR reviewer IS NULL OR applicant=reviewer THEN
   RAISE EXCEPTION 'Independent V3 finance actors required' USING ERRCODE='42501';
 END IF;
 intent := jsonb_build_array('difference',p_applicant,p_reviewer,p_id,p_version,p_decision);
 PERFORM pg_advisory_xact_lock(10622409,hashtext(p_approval::text));
 SELECT * INTO prior FROM cdq_admin_finance.decisions WHERE approval_id=p_approval;
 IF FOUND THEN
   IF prior.intent<>intent THEN RAISE EXCEPTION 'Conflicting resolution decision' USING ERRCODE='23505'; END IF;
   RETURN prior.receipt;
 END IF;
 result := jsonb_build_object('decision',p_decision,'v3_request_id',p_request);
 IF p_decision='approved' THEN
   SELECT user_id INTO account FROM public.reconciliation_differences WHERE id=p_id;
   IF account IS NULL THEN RAISE EXCEPTION 'Missing difference' USING ERRCODE='P0002'; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(account::text,23));
   IF cdq_admin_finance.difference_state(p_id)->>'version' IS DISTINCT FROM p_version THEN
     RAISE EXCEPTION 'Settlement version changed' USING ERRCODE='40001';
   END IF;
   INSERT INTO public.admin_approval_requests(id,requester_id,module,action,resource_id,reason,
     permission,approve_permission,status,idempotency_key)
   VALUES(p_approval,applicant,'finance','difference.resolve',p_id::text,'对账差异核验销项',
     'finance:edit','finance:approve','approved','cdq-difference:'||p_approval::text);
   INSERT INTO public.admin_approval_decisions(approval_id,requester_id,reviewer_id,decision,reason)
   VALUES(p_approval,applicant,reviewer,'approved','申报金额与原生入账一致');
   INSERT INTO public.reconciliation_difference_resolutions(difference_id,approval_id,settlement_version)
   VALUES(p_id,p_approval,p_version);
   INSERT INTO public.financial_audit_events(user_id,entity_id,action,request_id)
   VALUES(account,p_id,'admin.reconciliation.difference_resolved',p_request);
   result := result || jsonb_build_object('difference_id',p_id);
 END IF;
 INSERT INTO cdq_admin_finance.decisions(approval_id,intent,receipt) VALUES(p_approval,intent,result);
 RETURN result;
END
$sql$;

ALTER FUNCTION cdq_admin_finance.difference_state(uuid) OWNER TO cdq_v3_finance_executor;
ALTER FUNCTION cdq_admin_finance.difference_preview(uuid,uuid,uuid) OWNER TO cdq_v3_finance_executor;
ALTER FUNCTION cdq_admin_finance.difference_decide(uuid,uuid,uuid,uuid,uuid,text,text,uuid) OWNER TO cdq_v3_finance_executor;
REVOKE CREATE ON SCHEMA cdq_admin_finance FROM cdq_v3_finance_executor;
REVOKE ALL ON FUNCTION cdq_admin_finance.difference_state(uuid), cdq_admin_finance.difference_preview(uuid,uuid,uuid),
  cdq_admin_finance.difference_decide(uuid,uuid,uuid,uuid,uuid,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cdq_admin_finance.difference_preview(uuid,uuid,uuid),
  cdq_admin_finance.difference_decide(uuid,uuid,uuid,uuid,uuid,text,text,uuid) TO cdq_v3_finance_operator;
COMMIT;
