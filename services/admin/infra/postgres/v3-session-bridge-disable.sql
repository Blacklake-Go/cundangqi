BEGIN;
REVOKE EXECUTE ON FUNCTION cdq_admin_session.revoke_sessions(uuid,uuid,uuid,text,text,text,uuid)
  FROM cdq_v3_session_operator;
COMMIT;
