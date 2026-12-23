-- Apply as the migration owner to a dedicated environment after migrations 00–10.
-- The DBA creates cdq_admin_runtime as a standalone LOGIN with no role memberships.
BEGIN;

GRANT USAGE ON SCHEMA public TO cdq_admin_runtime;

SET LOCAL search_path = public, pg_catalog;

GRANT SELECT ON TABLE
  admin_schema_versions, admin_users, admin_credentials, admin_mfa_credentials, admin_recovery_codes,
  admin_password_resets, admin_sessions, admin_ip_allowlist, admin_rate_limits, admin_roles, admin_permissions,
  admin_user_roles, admin_role_permissions, admin_approval_requests, admin_approval_decisions,
  admin_audit_events, admin_commands, admin_enrollment_requests, admin_revoked_permissions,
  admin_system_settings, admin_backup_snapshots, admin_restore_requests, admin_system_changes,
  admin_export_jobs, admin_export_download_grants, admin_finance_export_grants, admin_monthly_snapshots,
  admin_sensitive_access_grants, users, user_profiles, user_channel_accounts,
  user_installations, refresh_tokens, user_security_events, user_data_requests, user_merge_records,
  schedules, schedule_status_logs, schedule_pricing, clients, tasks, business_followups, business_followup_logs,
  payers, settlements, transactions, payment_records, reconciliation_statements, reconciliation_items,
  portfolio_assets, profile_measurements, audit_logs, platform_apps, app_versions, app_releases,
  feature_flags, feature_flag_rules, maintenance_windows, announcements, notification_consents,
  notification_jobs, notification_delivery_logs, wechat_templates, legal_documents, legal_document_versions,
  user_legal_consents, support_tickets, support_ticket_assignments, support_ticket_messages, analytics_events,
  ai_platforms, mcp_servers, mcp_server_health_checks, agent_tools, agent_skills, agent_skill_versions,
  agent_skill_tool_bindings, cli_clients, device_authorizations, oauth_clients, oauth_redirect_uris,
  oauth_scopes, user_agent_connections, agent_tokens, agent_call_logs, agent_config_versions,
  social_auth_settings, social_auth_brand_icons, admin_smtp_settings, admin_app_share_covers,
  admin_mac_client_config, admin_mac_client_assets, admin_sms_settings, support_ticket_attachments
TO cdq_admin_runtime;

GRANT SELECT (user_id, provider, status, verified_at, last_used_at) ON user_identity_credentials TO cdq_admin_runtime;

GRANT INSERT ON TABLE
  admin_users, admin_password_resets, admin_sessions, admin_rate_limits, admin_roles, admin_permissions,
  admin_user_roles, admin_role_permissions, admin_revoked_permissions, admin_approval_requests,
  admin_approval_decisions, admin_audit_events, admin_commands, admin_enrollment_requests, admin_system_settings,
  admin_restore_requests, admin_system_changes, admin_export_jobs, admin_export_download_grants,
  admin_finance_export_grants, admin_monthly_snapshots, admin_sensitive_access_grants, reconciliation_statements,
  reconciliation_items, reconciliation_audit_logs, settlement_adjustments, app_versions, app_releases,
  feature_flags, feature_flag_rules, maintenance_windows, announcements, notification_jobs, wechat_templates,
  legal_documents, legal_document_versions, support_tickets, support_ticket_assignments,
  support_ticket_messages, ai_platforms, mcp_servers, agent_tools, agent_skills, agent_skill_versions,
  agent_skill_tool_bindings, cli_clients, oauth_clients, oauth_redirect_uris, oauth_scopes,
  agent_call_logs, agent_config_versions,
  social_auth_settings, social_auth_brand_icons, admin_smtp_settings, admin_app_share_covers,
  admin_mac_client_config, admin_mac_client_assets, admin_sms_settings, support_ticket_attachments
TO cdq_admin_runtime;

GRANT UPDATE (status, revision) ON admin_users TO cdq_admin_runtime;
GRANT UPDATE (password_hash, changed_at) ON admin_credentials TO cdq_admin_runtime;
GRANT UPDATE (last_step) ON admin_mfa_credentials TO cdq_admin_runtime;
GRANT UPDATE (used_at) ON admin_recovery_codes TO cdq_admin_runtime;
GRANT UPDATE (code_hash, expires_at) ON admin_password_resets TO cdq_admin_runtime;
GRANT UPDATE (token_hash, revoked_at) ON admin_sessions TO cdq_admin_runtime;
GRANT UPDATE (attempts, expires_at) ON admin_rate_limits TO cdq_admin_runtime;
GRANT UPDATE (status) ON admin_approval_requests TO cdq_admin_runtime;
GRANT UPDATE (result) ON admin_commands TO cdq_admin_runtime;
GRANT UPDATE (used_at, revoked_at) ON admin_export_download_grants, admin_finance_export_grants TO cdq_admin_runtime;
GRANT UPDATE (used_at) ON admin_sensitive_access_grants TO cdq_admin_runtime;

GRANT UPDATE (status, canonical_user_id, delete_after, updated_at) ON users TO cdq_admin_runtime;
GRANT UPDATE (status) ON user_channel_accounts TO cdq_admin_runtime;
GRANT UPDATE (revoked_at) ON refresh_tokens TO cdq_admin_runtime;
GRANT UPDATE (resolved_at, resolved_by) ON user_security_events TO cdq_admin_runtime;
GRANT UPDATE (status, assigned_to, updated_at) ON user_data_requests TO cdq_admin_runtime;
GRANT UPDATE (merged_at, merge_snapshot, approval_id) ON user_merge_records TO cdq_admin_runtime;
GRANT UPDATE (approved_adjustment_amount, outstanding_amount, status, updated_at) ON settlements TO cdq_admin_runtime;

GRANT UPDATE (current_version, minimum_version) ON platform_apps TO cdq_admin_runtime;
GRANT UPDATE (key) ON feature_flags TO cdq_admin_runtime;
GRANT UPDATE (title, body, app_id, starts_at, status, updated_at) ON announcements TO cdq_admin_runtime;
GRANT UPDATE (quota) ON wechat_templates TO cdq_admin_runtime;
GRANT UPDATE (title) ON legal_documents TO cdq_admin_runtime;
GRANT UPDATE (status) ON support_tickets TO cdq_admin_runtime;
GRANT UPDATE (enabled) ON mcp_servers TO cdq_admin_runtime;
GRANT UPDATE (status, tested_at) ON agent_tools TO cdq_admin_runtime;
GRANT UPDATE (name) ON agent_skills TO cdq_admin_runtime;
GRANT UPDATE (revoked_at) ON device_authorizations, agent_tokens TO cdq_admin_runtime;
GRANT UPDATE (status) ON user_agent_connections TO cdq_admin_runtime;
GRANT UPDATE (revision, platform_available, default_fallback_region, providers_json, policies_json, updated_at, updated_by) ON social_auth_settings TO cdq_admin_runtime;
GRANT UPDATE (enabled, host, port, encryption, username, encrypted_password, from_email, from_name, last_verified_at, last_test_status, last_test_message, updated_at, updated_by) ON admin_smtp_settings TO cdq_admin_runtime;
GRANT UPDATE (enabled, provider, encrypted_access_key_id, access_key_id_hint, encrypted_secret_access_key, encrypted_session_token, sms_account, template_code_key, cn_sign, cn_login_template_id, cn_first_login_template_id, cn_change_current_template_id, cn_change_new_template_id, cn_link_template_id, cn_unlink_template_id, cn_merge_template_id, intl_sign, intl_login_template_id, intl_first_login_template_id, intl_change_current_template_id, intl_change_new_template_id, intl_link_template_id, intl_unlink_template_id, intl_merge_template_id, last_verified_at, last_send_status, last_send_message, updated_at, updated_by) ON admin_sms_settings TO cdq_admin_runtime;
GRANT UPDATE (friend_image_url, timeline_image_url, updated_at, updated_by, revision) ON admin_app_share_covers TO cdq_admin_runtime;
GRANT UPDATE (website_url, ios_download_url, android_download_url, wechat_qr_image_url, wechat_qr_caption, website_icon_url, wechat_icon_url, ios_icon_url, android_icon_url, updated_at, updated_by, revision) ON admin_mac_client_config TO cdq_admin_runtime;

-- PostgreSQL row locks require UPDATE on at least one column. These reference
-- rows participate in settlement, consent or OAuth approval transactions.
GRANT UPDATE (title) ON schedules TO cdq_admin_runtime;
GRANT UPDATE (name) ON payers, oauth_clients TO cdq_admin_runtime;
GRANT UPDATE (revoked_at) ON notification_consents TO cdq_admin_runtime;

GRANT DELETE ON TABLE admin_password_resets, admin_user_roles, admin_role_permissions,
  admin_revoked_permissions, oauth_scopes TO cdq_admin_runtime;

COMMIT;
