CREATE TABLE announcements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),title text NOT NULL, body text NOT NULL, app_id text REFERENCES platform_apps,
 starts_at timestamptz NOT NULL DEFAULT now(),status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','revoked')),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notification_consents (
 user_id uuid REFERENCES users,channel text NOT NULL, authorized_until timestamptz NOT NULL, revoked_at timestamptz,PRIMARY KEY(user_id,channel)
);
CREATE TABLE wechat_templates (id text PRIMARY KEY,title text NOT NULL,quota int NOT NULL CHECK(quota>=0));
CREATE TABLE notification_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users,channel text NOT NULL,
 template_id text REFERENCES wechat_templates,body text NOT NULL,status text NOT NULL DEFAULT 'queued',created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notification_delivery_logs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), job_id uuid NOT NULL REFERENCES notification_jobs, status text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE legal_documents (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),title text NOT NULL UNIQUE);
CREATE TABLE legal_document_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),document_id uuid NOT NULL REFERENCES legal_documents,version text NOT NULL,
 body text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),approval_id uuid REFERENCES admin_approval_requests UNIQUE,
 UNIQUE(document_id,version)
);
CREATE TABLE user_legal_consents (user_id uuid REFERENCES users,version_id uuid REFERENCES legal_document_versions, consented_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,version_id));
CREATE TABLE support_ticket_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),ticket_id uuid NOT NULL REFERENCES support_tickets,
 admin_id uuid NOT NULL REFERENCES admin_users, body text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE support_ticket_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),ticket_id uuid NOT NULL REFERENCES support_tickets,
 admin_id uuid NOT NULL REFERENCES admin_users,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE analytics_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users,feature text NOT NULL,
 channel text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX analytics_time ON analytics_events(created_at,user_id);
