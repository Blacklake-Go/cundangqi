-- Apply after V3 011-reconciliation and v3-finance-bridge.sql. Reapply after native 021.
BEGIN;
GRANT CREATE ON SCHEMA cdq_admin_finance TO cdq_v3_finance_executor;
GRANT SELECT (client_id,client_name,title,category,start_at,end_at) ON public.settlement_records TO cdq_v3_finance_executor;
GRANT SELECT (user_id,timezone) ON public.user_profiles TO cdq_v3_finance_executor;
GRANT SELECT (user_id,schedule_id,line_kind,mode,quantity,unit_price) ON public.schedule_pricing_items TO cdq_v3_finance_executor;
GRANT SELECT (user_id,payer_id,month,currency,created_at,id,actual,reason) ON public.reconciliation_differences TO cdq_v3_finance_executor;
GRANT SELECT (id,user_id,payer_id,month,currency,version) ON public.reconciliation_statements TO cdq_v3_finance_executor;
GRANT INSERT ON public.reconciliation_statements,public.reconciliation_items TO cdq_v3_finance_executor;
DO $grant$
BEGIN
 IF to_regclass('public.open_reconciliation_differences') IS NOT NULL THEN
   GRANT SELECT (id,user_id,payer_id,month,currency) ON public.open_reconciliation_differences TO cdq_v3_finance_executor;
 END IF;
END
$grant$;

CREATE OR REPLACE FUNCTION cdq_admin_finance.monthly_difference(p_user uuid,p_payer uuid,p_month date,p_currency text)
RETURNS uuid LANGUAGE plpgsql STABLE STRICT SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE result uuid;
BEGIN
 IF to_regclass('public.open_reconciliation_differences') IS NOT NULL THEN
   SELECT id INTO result FROM public.open_reconciliation_differences
    WHERE (user_id,payer_id,month,currency)=(p_user,p_payer,p_month,p_currency);
 ELSE
   SELECT id INTO result FROM public.reconciliation_differences
    WHERE (user_id,payer_id,month,currency)=(p_user,p_payer,p_month,p_currency)
    ORDER BY created_at DESC,id DESC LIMIT 1;
 END IF;
 RETURN result;
END
$sql$;

-- Keep the key order of native JSON, removing only inter-token whitespace.
CREATE OR REPLACE FUNCTION cdq_admin_finance.compact_json(p json) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT CASE json_typeof(p)
   WHEN 'object' THEN (SELECT '{'||coalesce(string_agg(to_json(k)::text||':'||
      cdq_admin_finance.compact_json(v),',' ORDER BY i),'')||'}' FROM json_each(p) WITH ORDINALITY e(k,v,i))
   WHEN 'array' THEN (SELECT '['||coalesce(string_agg(cdq_admin_finance.compact_json(v),',' ORDER BY i),'')||']'
      FROM json_array_elements(p) WITH ORDINALITY e(v,i))
   ELSE p::text
 END
$sql$;

CREATE OR REPLACE FUNCTION cdq_admin_finance.monthly_state(p_ids uuid[],p_payer uuid,p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE STRICT SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE
  owner_id uuid;
  zone text;
  unit text;
  month_key text;
  group_json json;
  receipt_keys json;
  difference_id uuid;
  pending boolean;
  selected uuid[];
  version text;
BEGIN
 IF extract(day FROM p_month)<>1 OR cardinality(p_ids) NOT BETWEEN 1 AND 500 THEN
   RAISE EXCEPTION 'Invalid monthly scope' USING ERRCODE='22023';
 END IF;
 SELECT b.user_id,p.timezone,b.currency INTO owner_id,zone,unit
 FROM public.settlement_records b JOIN public.user_profiles p ON p.user_id=b.user_id
 WHERE b.schedule_id=p_ids[1];
 IF owner_id IS NULL THEN RAISE EXCEPTION 'Missing monthly scope' USING ERRCODE='P0002'; END IF;
 month_key := to_char(p_month,'YYYY-MM');
 WITH entries AS (
   SELECT b.schedule_id,b.title,b.category,b.start_at,b.end_at,b.receivable,b.received,
     b.approved_adjustment,b.outstanding,b.pending_adjustments,coalesce(b.client_name,b.title) payer_name,
     pi.mode,pi.quantity,pi.unit_price,
     ARRAY(SELECT l.id FROM public.ledger_entries l
       WHERE (l.user_id,l.schedule_id)=(b.user_id,b.schedule_id)
       AND l.payment_id IS NOT NULL AND l.reversal_id IS NULL ORDER BY l.id) receipts
   FROM public.settlement_records b
   LEFT JOIN public.schedule_pricing_items pi ON (pi.schedule_id,pi.user_id)=(b.schedule_id,b.user_id) AND pi.line_kind='base'
   WHERE b.user_id=owner_id AND b.currency=unit AND b.schedule_status<>'cancelled'
     AND coalesce(b.client_id,b.schedule_id)=p_payer
     AND b.start_at>=p_month::timestamp AT TIME ZONE zone
     AND b.start_at<(p_month+interval '1 month') AT TIME ZONE zone
 ), g AS (
   SELECT max(e.payer_name) payer_name,count(*) n,
     CASE WHEN count(*)=count(e.receivable) THEN sum(e.receivable) END receivable,
     sum(e.received) received,sum(e.approved_adjustment) approved_adjustment,
     CASE WHEN count(*)=count(e.outstanding) THEN sum(e.outstanding) END outstanding,
     bool_or(e.pending_adjustments>0) has_pending,json_agg(e.receipts ORDER BY e.schedule_id) receipts,
     array_agg(e.schedule_id ORDER BY e.schedule_id) ids,
     json_agg(json_build_object('schedule_id',e.schedule_id,'title',e.title,'category',e.category,
       'start_at',e.start_at,'end_at',e.end_at,'mode',e.mode,'unit_price',e.unit_price::text,
       'quantity',e.quantity::text,'receivable',e.receivable::text,'received',e.received::text,
       'approved_adjustment',e.approved_adjustment::text,'outstanding',e.outstanding::text)
       ORDER BY e.start_at,e.schedule_id) items
   FROM entries e
 )
 SELECT json_build_object(
   'payer_id',p_payer,'currency',unit,'payer_name',g.payer_name,'receivable',g.receivable::text,
   'received',g.received::text,'approved_adjustment',g.approved_adjustment::text,'outstanding',g.outstanding::text,
   'items',g.items,'difference',NULL::json,'status',CASE WHEN g.outstanding=0 THEN 'settled' ELSE 'pending' END
 ),g.receipts,cdq_admin_finance.monthly_difference(owner_id,p_payer,p_month,unit),g.has_pending,g.ids
 INTO group_json,receipt_keys,difference_id,pending,selected
 FROM g WHERE g.n>0;

 IF selected IS DISTINCT FROM ARRAY(SELECT unnest(p_ids) ORDER BY 1) THEN
   RAISE EXCEPTION 'Monthly group is incomplete' USING ERRCODE='PZ001';
 END IF;
 IF pending OR difference_id IS NOT NULL OR group_json->>'receivable' IS NULL OR (group_json->>'outstanding')::numeric<0 THEN
   RAISE EXCEPTION 'Monthly group is blocked' USING ERRCODE='PZ002';
 END IF;
 -- This tuple is the native V3 reconciliation version input.
 version := encode(sha256(convert_to(cdq_admin_finance.compact_json(json_build_array(
   owner_id,month_key,group_json,receipt_keys,difference_id,pending
 )),'UTF8')),'hex');
 RETURN jsonb_build_object('user_id',owner_id,'snapshot',group_json::jsonb ||
   jsonb_build_object('version',version,'month',month_key));
END
$sql$;

CREATE OR REPLACE FUNCTION cdq_admin_finance.monthly_preview(p_source uuid,p_actor uuid,p_ids uuid[],p_payer uuid,p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
BEGIN
 IF NOT EXISTS(SELECT FROM cdq_admin_finance.source WHERE source_id=p_source) THEN
   RAISE EXCEPTION 'Monthly source has changed' USING ERRCODE='22023';
 END IF;
 IF cdq_admin_finance.actor(p_actor,'finance:approve') IS NULL THEN
   RAISE EXCEPTION 'Unbound finance applicant' USING ERRCODE='42501';
 END IF;
 RETURN cdq_admin_finance.monthly_state(p_ids,p_payer,p_month);
END
$sql$;

CREATE OR REPLACE FUNCTION cdq_admin_finance.monthly_decide(
 p_source uuid,p_approval uuid,p_requester uuid,p_reviewer uuid,p_ids uuid[],p_payer uuid,p_month date,
 p_version text,p_verdict text,p_request uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE
 prior cdq_admin_finance.decisions%ROWTYPE;
 intent jsonb;
 response jsonb;
 v_snapshot jsonb;
 owner_id uuid;
 v_statement_id uuid;
 applicant uuid;
 reviewer uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' OR
   NOT EXISTS(SELECT FROM cdq_admin_finance.source WHERE source_id=p_source) THEN
   RAISE EXCEPTION 'Monthly source is unavailable' USING ERRCODE='22023';
 END IF;
 IF p_requester=p_reviewer OR p_verdict NOT IN ('approved','rejected') OR p_version !~ '^[a-f0-9]{64}$' THEN
   RAISE EXCEPTION 'Invalid monthly command' USING ERRCODE='22023';
 END IF;
 intent := jsonb_build_array('monthly',p_requester,p_reviewer,p_ids,p_payer,p_month,p_version,p_verdict);
 PERFORM pg_advisory_xact_lock(10622409,hashtext(p_approval::text));
 SELECT * INTO prior FROM cdq_admin_finance.decisions WHERE approval_id=p_approval;
 IF FOUND THEN
   IF prior.intent<>intent THEN RAISE EXCEPTION 'Conflicting finance decision' USING ERRCODE='23505'; END IF;
   RETURN prior.receipt;
 END IF;
 applicant := cdq_admin_finance.actor(p_requester,'finance:approve');
 reviewer := cdq_admin_finance.actor(p_reviewer,'finance:approve');
 IF applicant IS NULL OR reviewer IS NULL OR applicant=reviewer THEN
   RAISE EXCEPTION 'Independent V3 finance actors required' USING ERRCODE='42501';
 END IF;
 response := jsonb_build_object('decision',p_verdict,'v3_request_id',p_request);
 IF p_verdict='approved' THEN
   SELECT s.user_id INTO owner_id FROM public.schedules s WHERE s.id=p_ids[1];
   IF owner_id IS NULL THEN RAISE EXCEPTION 'Missing monthly scope' USING ERRCODE='P0002'; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(owner_id::text,23));
   v_snapshot := cdq_admin_finance.monthly_state(p_ids,p_payer,p_month)->'snapshot';
   IF v_snapshot->>'version' IS DISTINCT FROM p_version THEN
     RAISE EXCEPTION 'Monthly version has changed' USING ERRCODE='40001';
   END IF;
   INSERT INTO public.reconciliation_statements(user_id,month,currency,payer_id,version,receivable,received,approved_adjustment,outstanding,snapshot)
    VALUES(owner_id,p_month,v_snapshot->>'currency',p_payer,p_version,(v_snapshot->>'receivable')::numeric,
      (v_snapshot->>'received')::numeric,(v_snapshot->>'approved_adjustment')::numeric,(v_snapshot->>'outstanding')::numeric,v_snapshot)
    ON CONFLICT (user_id,month,payer_id,currency,version) DO NOTHING RETURNING id INTO v_statement_id;
   IF v_statement_id IS NULL THEN
     SELECT s.id INTO STRICT v_statement_id FROM public.reconciliation_statements s
     WHERE (s.user_id,s.month,s.payer_id,s.currency,s.version)=(owner_id,p_month,p_payer,v_snapshot->>'currency',p_version);
   ELSE
     INSERT INTO public.reconciliation_items(statement_id,user_id,schedule_id,snapshot)
      SELECT v_statement_id,owner_id,(item->>'schedule_id')::uuid,item FROM jsonb_array_elements(v_snapshot->'items') item;
   END IF;
   INSERT INTO public.financial_audit_events(user_id,entity_id,action,request_id)
    VALUES(owner_id,v_statement_id,'admin.reconciliation.confirmed',p_request);
   response := response || jsonb_build_object('statement_id',v_statement_id);
 END IF;
 INSERT INTO cdq_admin_finance.decisions(approval_id,intent,receipt) VALUES(p_approval,intent,response);
 RETURN response;
END
$sql$;

ALTER FUNCTION cdq_admin_finance.compact_json(json) OWNER TO cdq_v3_finance_executor;
ALTER FUNCTION cdq_admin_finance.monthly_difference(uuid,uuid,date,text) OWNER TO cdq_v3_finance_executor;
ALTER FUNCTION cdq_admin_finance.monthly_state(uuid[],uuid,date) OWNER TO cdq_v3_finance_executor;
ALTER FUNCTION cdq_admin_finance.monthly_preview(uuid,uuid,uuid[],uuid,date) OWNER TO cdq_v3_finance_executor;
ALTER FUNCTION cdq_admin_finance.monthly_decide(uuid,uuid,uuid,uuid,uuid[],uuid,date,text,text,uuid) OWNER TO cdq_v3_finance_executor;
REVOKE CREATE ON SCHEMA cdq_admin_finance FROM cdq_v3_finance_executor;
REVOKE ALL ON FUNCTION cdq_admin_finance.compact_json(json),cdq_admin_finance.monthly_difference(uuid,uuid,date,text),cdq_admin_finance.monthly_state(uuid[],uuid,date),
 cdq_admin_finance.monthly_preview(uuid,uuid,uuid[],uuid,date),
 cdq_admin_finance.monthly_decide(uuid,uuid,uuid,uuid,uuid[],uuid,date,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cdq_admin_finance.monthly_preview(uuid,uuid,uuid[],uuid,date),
 cdq_admin_finance.monthly_decide(uuid,uuid,uuid,uuid,uuid[],uuid,date,text,text,uuid) TO cdq_v3_finance_operator;
COMMIT;
