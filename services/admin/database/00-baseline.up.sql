
CREATE TABLE users (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 wechat_openid VARCHAR(128) UNIQUE NOT NULL,
 wechat_unionid VARCHAR(128),
 status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled','deleting','deleted')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_profiles (
 user_id UUID PRIMARY KEY REFERENCES users(id),
 nickname VARCHAR(80), avatar_url TEXT, stage_name VARCHAR(100),
 profession_types TEXT[] NOT NULL DEFAULT '{}',
 phone VARCHAR(40), email VARCHAR(254),
 currency CHAR(3) NOT NULL DEFAULT 'CNY',
 timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
 reminder_enabled BOOLEAN NOT NULL DEFAULT TRUE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE clients (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 name VARCHAR(160) NOT NULL,
 contact_name VARCHAR(100), phone VARCHAR(40), wechat_id VARCHAR(100), email VARCHAR(254),
 notes TEXT, archived_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(id,user_id)
);
CREATE INDEX idx_clients_user_name ON clients(user_id,name);

CREATE TABLE business_followups (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 client_id UUID,
 client_display_name VARCHAR(160) NOT NULL,
 content TEXT NOT NULL,
 quote_amount NUMERIC(18,2) CHECK(quote_amount IS NULL OR quote_amount >= 0),
 currency CHAR(3) NOT NULL DEFAULT 'CNY',
 stage VARCHAR(30) NOT NULL CHECK(stage IN ('initial_contact','negotiating','deposit_pending','converted','closed')),
 contact_name VARCHAR(100), contact_method VARCHAR(100),
 next_followup_at TIMESTAMPTZ, notes TEXT,
 converted_schedule_id UUID,
 deleted_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(id,user_id),
 FOREIGN KEY(client_id,user_id) REFERENCES clients(id,user_id)
);
CREATE INDEX idx_followups_user_stage ON business_followups(user_id,stage,updated_at DESC);

CREATE TABLE business_followup_logs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 followup_id UUID NOT NULL,
 method VARCHAR(20) NOT NULL CHECK(method IN ('wechat','phone','offline','other')),
 summary TEXT NOT NULL,
 stage_after VARCHAR(30),
 next_followup_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(followup_id,user_id) REFERENCES business_followups(id,user_id)
);

CREATE TABLE payers (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 name VARCHAR(160) NOT NULL,
 client_id UUID,
 contact_name VARCHAR(100), contact_info VARCHAR(160), notes TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(id,user_id),
 FOREIGN KEY(client_id,user_id) REFERENCES clients(id,user_id)
);

CREATE TABLE schedules (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 client_id UUID,
 title VARCHAR(200) NOT NULL,
 category VARCHAR(60) NOT NULL,
 status VARCHAR(20) NOT NULL CHECK(status IN ('confirmed','pending','cancelled','completed')),
 start_at TIMESTAMPTZ NOT NULL, end_at TIMESTAMPTZ NOT NULL,
 timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
 location_name TEXT, location_address TEXT, location_lat NUMERIC(10,7), location_lng NUMERIC(10,7), poi_id VARCHAR(160),
 contact_name VARCHAR(100), contact_phone VARCHAR(40),
 quote_amount NUMERIC(18,2) CHECK(quote_amount IS NULL OR quote_amount >= 0),
 currency CHAR(3) NOT NULL DEFAULT 'CNY',
 work_description TEXT, notes TEXT,
 completed_at TIMESTAMPTZ, conflict_override BOOLEAN NOT NULL DEFAULT FALSE,
 deleted_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK(start_at < end_at),
 UNIQUE(id,user_id),
 FOREIGN KEY(client_id,user_id) REFERENCES clients(id,user_id)
);
CREATE INDEX idx_schedules_user_time ON schedules(user_id,start_at,end_at) WHERE deleted_at IS NULL;
CREATE INDEX idx_schedules_user_status ON schedules(user_id,status,start_at) WHERE deleted_at IS NULL;

ALTER TABLE business_followups ADD CONSTRAINT fk_followups_converted_schedule FOREIGN KEY(converted_schedule_id,user_id) REFERENCES schedules(id,user_id);

CREATE TABLE schedule_pricing (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 schedule_id UUID NOT NULL UNIQUE,
 billing_mode VARCHAR(20) NOT NULL CHECK(billing_mode IN ('hourly','daily','per_event')),
 unit_rate NUMERIC(18,2) NOT NULL CHECK(unit_rate >= 0),
 units NUMERIC(12,3) NOT NULL CHECK(units >= 0),
 unit_label VARCHAR(30) NOT NULL,
 calculated_quote NUMERIC(18,2) NOT NULL CHECK(calculated_quote >= 0),
 currency CHAR(3) NOT NULL DEFAULT 'CNY',
 pricing_rule_version VARCHAR(40) NOT NULL,
 calculation_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id)
);

CREATE TABLE schedule_status_logs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 schedule_id UUID NOT NULL,
 from_status VARCHAR(20), to_status VARCHAR(20) NOT NULL, reason TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id)
);

CREATE TABLE availability_blocks (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 start_at TIMESTAMPTZ NOT NULL, end_at TIMESTAMPTZ NOT NULL,
 timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
 notes TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK(start_at < end_at), UNIQUE(id,user_id)
);
CREATE INDEX idx_availability_user_time ON availability_blocks(user_id,start_at,end_at);

CREATE TABLE vacation_blocks (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 start_at TIMESTAMPTZ NOT NULL, end_at TIMESTAMPTZ NOT NULL,
 timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
 notes TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK(start_at < end_at), UNIQUE(id,user_id)
);
CREATE INDEX idx_vacation_user_time ON vacation_blocks(user_id,start_at,end_at);

CREATE TABLE tasks (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 schedule_id UUID,
 title VARCHAR(200) NOT NULL,
 category VARCHAR(40) NOT NULL,
 status VARCHAR(20) NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','done','cancelled')),
 priority VARCHAR(12) NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high')),
 due_at TIMESTAMPTZ, reminder_at TIMESTAMPTZ, notes TEXT,
 completed_at TIMESTAMPTZ, deleted_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id)
);
CREATE INDEX idx_tasks_user_status_due ON tasks(user_id,status,due_at) WHERE deleted_at IS NULL;

CREATE TABLE finance_categories (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 type VARCHAR(12) NOT NULL CHECK(type IN ('income','expense')),
 name VARCHAR(80) NOT NULL,
 sort_order INTEGER NOT NULL DEFAULT 0,
 is_active BOOLEAN NOT NULL DEFAULT TRUE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(id,user_id),
 UNIQUE(user_id,type,name)
);

CREATE TABLE transactions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 schedule_id UUID,
 type VARCHAR(12) NOT NULL CHECK(type IN ('income','expense','adjustment')),
 category VARCHAR(60) NOT NULL,
 amount NUMERIC(18,2) NOT NULL CHECK(amount > 0),
 currency CHAR(3) NOT NULL DEFAULT 'CNY',
 occurred_at TIMESTAMPTZ NOT NULL,
 payment_method VARCHAR(40), description TEXT,
 source_type VARCHAR(40) NOT NULL DEFAULT 'manual',
 source_id UUID,
 idempotency_key VARCHAR(128),
 reversed_transaction_id UUID,
 reversed_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(id,user_id), UNIQUE(user_id,idempotency_key),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id),
 FOREIGN KEY(reversed_transaction_id,user_id) REFERENCES transactions(id,user_id)
);
CREATE INDEX idx_transactions_user_date ON transactions(user_id,occurred_at DESC);

CREATE TABLE settlements (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 schedule_id UUID NOT NULL UNIQUE,
 receivable_amount NUMERIC(18,2) NOT NULL CHECK(receivable_amount >= 0),
 received_amount NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK(received_amount >= 0),
 approved_adjustment_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
 outstanding_amount NUMERIC(18,2) NOT NULL CHECK(outstanding_amount >= 0),
 currency CHAR(3) NOT NULL DEFAULT 'CNY',
 due_at TIMESTAMPTZ,
 status VARCHAR(20) NOT NULL CHECK(status IN ('unpaid','partial','paid','overdue','cancelled')),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK(received_amount + approved_adjustment_amount + outstanding_amount = receivable_amount),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id)
);

CREATE TABLE payment_records (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 schedule_id UUID NOT NULL,
 transaction_id UUID NOT NULL UNIQUE,
 stage VARCHAR(20) NOT NULL CHECK(stage IN ('deposit','installment','final','other')),
 amount NUMERIC(18,2) NOT NULL CHECK(amount > 0),
 currency CHAR(3) NOT NULL DEFAULT 'CNY',
 paid_at TIMESTAMPTZ NOT NULL,
 payment_method VARCHAR(40), notes TEXT,
 idempotency_key VARCHAR(128) NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(user_id,idempotency_key),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id),
 FOREIGN KEY(transaction_id,user_id) REFERENCES transactions(id,user_id)
);

CREATE TABLE reconciliation_statements (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 payer_id UUID NOT NULL,
 period_start DATE NOT NULL, period_end DATE NOT NULL,
 currency CHAR(3) NOT NULL DEFAULT 'CNY',
 status VARCHAR(20) NOT NULL CHECK(status IN ('draft','sent','reviewing','discrepancy','confirmed','settled','cancelled')),
 receivable_total NUMERIC(18,2) NOT NULL DEFAULT 0,
 received_total NUMERIC(18,2) NOT NULL DEFAULT 0,
 approved_adjustment_total NUMERIC(18,2) NOT NULL DEFAULT 0,
 outstanding_total NUMERIC(18,2) NOT NULL DEFAULT 0,
 snapshot_version INTEGER NOT NULL DEFAULT 1,
 immutable_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 confirmed_at TIMESTAMPTZ,
 UNIQUE(id,user_id),
 CHECK(period_start <= period_end),
 FOREIGN KEY(payer_id,user_id) REFERENCES payers(id,user_id)
);
CREATE INDEX idx_recon_user_period ON reconciliation_statements(user_id,period_start,period_end,status);

CREATE TABLE reconciliation_items (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 statement_id UUID NOT NULL,
 schedule_id UUID,
 item_snapshot JSONB NOT NULL,
 billing_mode VARCHAR(20),
 units NUMERIC(12,3),
 unit_rate NUMERIC(18,2),
 receivable_amount NUMERIC(18,2) NOT NULL,
 received_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
 difference_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(id,user_id),
 FOREIGN KEY(statement_id,user_id) REFERENCES reconciliation_statements(id,user_id),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id)
);

CREATE TABLE reconciliation_adjustments (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 statement_id UUID NOT NULL,
 item_id UUID,
 type VARCHAR(30) NOT NULL CHECK(type IN ('tax_withheld','platform_commission','overtime_delta','installment_pending','other')),
 amount NUMERIC(18,2) NOT NULL CHECK(amount >= 0),
 direction VARCHAR(12) NOT NULL CHECK(direction IN ('deduction','addition','deferred')),
 status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 notes TEXT, evidence_attachment_id UUID,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), approved_at TIMESTAMPTZ,
 FOREIGN KEY(statement_id,user_id) REFERENCES reconciliation_statements(id,user_id),
 FOREIGN KEY(item_id,user_id) REFERENCES reconciliation_items(id,user_id)
);

CREATE TABLE reconciliation_audit_logs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 statement_id UUID NOT NULL,
 action VARCHAR(80) NOT NULL,
 before_snapshot JSONB, after_snapshot JSONB,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(statement_id,user_id) REFERENCES reconciliation_statements(id,user_id)
);

CREATE TABLE profile_measurements (
 user_id UUID PRIMARY KEY REFERENCES users(id),
 height_cm NUMERIC(5,1), weight_kg NUMERIC(5,1), shoe_size VARCHAR(20),
 chest_cm NUMERIC(5,1), waist_cm NUMERIC(5,1), hips_cm NUMERIC(5,1),
 clothing_size VARCHAR(20), appearance_notes TEXT,
 visibility VARCHAR(20) NOT NULL DEFAULT 'private' CHECK(visibility='private'),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE portfolio_assets (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 category VARCHAR(40) NOT NULL,
 object_key TEXT NOT NULL UNIQUE,
 original_filename TEXT NOT NULL,
 content_type VARCHAR(120) NOT NULL,
 size_bytes BIGINT NOT NULL CHECK(size_bytes > 0),
 metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
 visibility VARCHAR(20) NOT NULL DEFAULT 'private' CHECK(visibility IN ('private','shared')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(id,user_id)
);

CREATE TABLE share_grants (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 asset_id UUID NOT NULL,
 recipient_scope VARCHAR(200) NOT NULL,
 expires_at TIMESTAMPTZ,
 revoked_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(asset_id,user_id) REFERENCES portfolio_assets(id,user_id)
);

CREATE TABLE attachments (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 schedule_id UUID,
 transaction_id UUID,
 object_key TEXT NOT NULL UNIQUE,
 original_filename TEXT NOT NULL,
 content_type VARCHAR(120) NOT NULL,
 size_bytes BIGINT NOT NULL CHECK(size_bytes > 0),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id),
 FOREIGN KEY(transaction_id,user_id) REFERENCES transactions(id,user_id)
);

ALTER TABLE reconciliation_adjustments ADD CONSTRAINT fk_reconciliation_adjustment_evidence FOREIGN KEY(evidence_attachment_id) REFERENCES attachments(id);

CREATE TABLE reminder_jobs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 related_type VARCHAR(24) NOT NULL,
 related_id UUID NOT NULL,
 remind_at TIMESTAMPTZ NOT NULL,
 channel VARCHAR(24) NOT NULL CHECK(channel IN ('in_app','wechat_subscribe')),
 status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0,
 last_error TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_reminder_due ON reminder_jobs(status,remind_at);

CREATE TABLE audit_logs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 action VARCHAR(80) NOT NULL,
 entity_type VARCHAR(60) NOT NULL,
 entity_id UUID,
 request_id VARCHAR(100),
 metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id),
 token_hash TEXT NOT NULL UNIQUE,
 expires_at TIMESTAMPTZ NOT NULL,
 revoked_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
