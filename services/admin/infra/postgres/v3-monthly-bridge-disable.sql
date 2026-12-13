BEGIN;
REVOKE EXECUTE ON FUNCTION cdq_admin_finance.monthly_preview(uuid,uuid,uuid[],uuid,date),
 cdq_admin_finance.monthly_decide(uuid,uuid,uuid,uuid,uuid[],uuid,date,text,text,uuid) FROM cdq_v3_finance_operator;
COMMIT;
