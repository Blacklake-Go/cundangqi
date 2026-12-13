BEGIN;
REVOKE EXECUTE ON FUNCTION cdq_admin_finance.preview(uuid,uuid,uuid),
 cdq_admin_finance.decide(uuid,uuid,uuid,uuid,uuid,text,text,numeric,text,text,uuid) FROM cdq_v3_finance_operator;
COMMIT;
