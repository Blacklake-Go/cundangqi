BEGIN;
REVOKE EXECUTE ON FUNCTION cdq_admin_finance.difference_preview(uuid,uuid,uuid),
  cdq_admin_finance.difference_decide(uuid,uuid,uuid,uuid,uuid,text,text,uuid) FROM cdq_v3_finance_operator;
COMMIT;
