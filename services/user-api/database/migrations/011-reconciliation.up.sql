CREATE TABLE reconciliation_statements(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users,
 payer_id uuid NOT NULL, month date NOT NULL CHECK(extract(day FROM month)=1),
 currency text NOT NULL CHECK(currency IN ('CNY','USD','HKD')),
 version text NOT NULL CHECK(version~'^[0-9a-f]{64}$'),
 receivable numeric NOT NULL, received numeric NOT NULL, approved_adjustment numeric NOT NULL,
 outstanding numeric NOT NULL CHECK(outstanding>=0 AND outstanding=receivable-received-approved_adjustment),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(id,user_id), UNIQUE(user_id,month,payer_id,currency,version)
);
CREATE TABLE reconciliation_items(
 statement_id uuid NOT NULL,user_id uuid NOT NULL REFERENCES users,schedule_id uuid NOT NULL,
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 PRIMARY KEY(statement_id,schedule_id),
 FOREIGN KEY(statement_id,user_id) REFERENCES reconciliation_statements(id,user_id),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id)
);
CREATE TABLE reconciliation_differences(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users,
 payer_id uuid NOT NULL,month date NOT NULL CHECK(extract(day FROM month)=1),
 currency text NOT NULL CHECK(currency IN ('CNY','USD','HKD')),
 reason text NOT NULL CHECK(reason IN ('tax','commission','overtime','instalment')),
 actual numeric(24,2) NOT NULL CHECK(actual>=0 AND actual<>'NaN'::numeric),
 version text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(user_id,month,payer_id,currency,version)
);
CREATE INDEX latest_difference ON reconciliation_differences(user_id,month,payer_id,currency,created_at DESC);
CREATE TRIGGER immutable_statement BEFORE UPDATE OR DELETE OR TRUNCATE ON reconciliation_statements FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER immutable_items BEFORE UPDATE OR DELETE OR TRUNCATE ON reconciliation_items FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER immutable_differences BEFORE UPDATE OR DELETE OR TRUNCATE ON reconciliation_differences FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
