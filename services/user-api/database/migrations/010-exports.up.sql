CREATE TABLE export_jobs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users,
 request_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','ready','failed','expired')),
 format text NOT NULL CHECK(format IN ('csv','xlsx')),
 filters jsonb NOT NULL,
 rows integer CHECK(rows>=0),
 content bytea,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz,
 CHECK((status='ready')=(content IS NOT NULL)),
 CHECK(status<>'ready' OR (expires_at IS NOT NULL AND rows IS NOT NULL))
);
CREATE INDEX export_pending ON export_jobs(created_at,id) WHERE status='pending';
CREATE INDEX export_expiry ON export_jobs(expires_at) WHERE status='ready';
CREATE INDEX export_owner ON export_jobs(user_id,created_at);
