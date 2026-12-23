-- Apply only in a reviewed V3 database. Create cdq_v3_admin_reader as a dedicated login first.
BEGIN;
GRANT USAGE ON SCHEMA public TO cdq_v3_admin_reader;
GRANT SELECT (id,root_code,status,created_at) ON public.users TO cdq_v3_admin_reader;
GRANT SELECT (user_id,full_name,nickname,stage_name,profession,timezone,avatar_url,avatar_source,avatar_updated_at,qq_profile,qq_profile_updated_at,wechat_profile,wechat_profile_updated_at) ON public.user_profiles TO cdq_v3_admin_reader;
GRANT SELECT (user_id,roles,updated_at) ON public.user_professional_profiles TO cdq_v3_admin_reader;
GRANT SELECT (user_id,updated_at) ON public.user_body_profiles TO cdq_v3_admin_reader;
GRANT SELECT (user_id,channel,channel_account_code,created_at)
  ON public.user_channel_accounts TO cdq_v3_admin_reader;
GRANT SELECT (user_id,provider,verified_at,revoked_at,phone_masked) ON public.user_identity_credentials TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,channel) ON public.user_installations TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,installation_id,created_at,expires_at,revoked_at,refresh_expires_at)
  ON public.user_sessions TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,event_type,request_id,created_at) ON public.user_identity_events TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,action,request_id,created_at) ON public.profile_audit_events TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,title,category,status,start_at,end_at,client_id,client_name,draft_id,currency,
  quote_amount,created_at,deleted_at) ON public.schedules TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,schedule_id,status,start_at,end_at,created_at) ON public.schedule_status_history TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,followup_id) ON public.schedule_drafts TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,title,category,priority,status,due_at,schedule_id,client_id,followup_id,created_at,deleted_at)
  ON public.todos TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,name,created_at,deleted_at) ON public.clients TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,client_name,stage,next_followup_at,created_at,updated_at,deleted_at)
  ON public.business_followups TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,followup_id,method,stage_after,created_at) ON public.followup_logs TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,entity_id,action,request_id,created_at) ON public.business_events TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,schedule_id,kind,category,amount,currency,occurred_at,occurred_on,method,payment_id,stage,reversal_id,reversed_at)
  ON public.ledger_entries TO cdq_v3_admin_reader;
GRANT SELECT (user_id,schedule_id,client_id,schedule_status,start_at,settlement_due,currency,quote_amount,
  receivable,received,approved_adjustment,outstanding,pending_adjustments) ON public.settlement_records TO cdq_v3_admin_reader;
GRANT SELECT (user_id,month,payer_id,currency) ON public.reconciliation_differences TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,payer_id,month,currency,version,receivable,received,approved_adjustment,outstanding,created_at)
  ON public.reconciliation_statements TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,kind,status,created_at) ON public.privacy_requests TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,target_user_id,status,created_at) ON public.user_merge_records TO cdq_v3_admin_reader;
GRANT SELECT (id,kind,version,content,effective_at) ON public.legal_documents TO cdq_v3_admin_reader;
GRANT SELECT (user_id,document_id,agreed_at) ON public.user_legal_consents TO cdq_v3_admin_reader;
GRANT SELECT (id,user_id,kind,source_id,trigger_at,read_at) ON public.reminders TO cdq_v3_admin_reader;
COMMIT;
