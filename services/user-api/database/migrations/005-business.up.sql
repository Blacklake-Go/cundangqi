CREATE TABLE client_commands(
 user_id uuid REFERENCES users NOT NULL,
 idempotency_key uuid NOT NULL,
 fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
 response jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,idempotency_key)
);
CREATE TABLE clients(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160),
 notes text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz,
 UNIQUE(id,user_id)
);
CREATE INDEX client_search ON clients(user_id,name) WHERE deleted_at IS NULL;
CREATE TABLE client_contacts(
 user_id uuid NOT NULL REFERENCES users,
 client_id uuid NOT NULL,
 encrypted_contact bytea NOT NULL CHECK(octet_length(encrypted_contact)>=29),
 PRIMARY KEY(client_id,user_id),
 FOREIGN KEY(client_id,user_id) REFERENCES clients(id,user_id)
);
CREATE TABLE business_followups(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users,
 client_id uuid,
 client_name text NOT NULL CHECK(length(btrim(client_name)) BETWEEN 1 AND 160),
 content text NOT NULL CHECK(length(btrim(content))>0),
 quote_amount numeric(18,2) CHECK(quote_amount>=0),
 currency text NOT NULL DEFAULT 'CNY' CHECK(currency IN ('CNY','USD','HKD')),
 stage text NOT NULL CHECK(stage IN ('initial_contact','negotiating','deposit_pending','converted')),
 next_followup_at timestamptz,
 encrypted_contact bytea,
 notes text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz,
 UNIQUE(id,user_id), FOREIGN KEY(client_id,user_id) REFERENCES clients(id,user_id)
);
CREATE INDEX followup_due ON business_followups(user_id,stage,next_followup_at) WHERE deleted_at IS NULL;
CREATE TABLE followup_logs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users, followup_id uuid NOT NULL,
 method text NOT NULL CHECK(method IN ('wechat','phone','offline')),
 summary text NOT NULL CHECK(length(btrim(summary))>0),
 stage_after text NOT NULL CHECK(stage_after IN ('initial_contact','negotiating','deposit_pending')),
 next_followup_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(followup_id,user_id) REFERENCES business_followups(id,user_id)
);
CREATE TABLE schedule_drafts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users, followup_id uuid,
 fields jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), consumed_at timestamptz,
 UNIQUE(id,user_id),UNIQUE(user_id,followup_id),
 FOREIGN KEY(followup_id,user_id) REFERENCES business_followups(id,user_id)
);
CREATE TABLE schedules(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 200),
 category text NOT NULL CHECK(length(btrim(category)) BETWEEN 1 AND 60),
 status text NOT NULL CHECK(status IN ('confirmed','pending','completed','cancelled')),
 start_at timestamptz NOT NULL, end_at timestamptz NOT NULL, CHECK(start_at<end_at),
 location text, client_id uuid, client_name text, encrypted_contact bytea, work_description text, notes text,
 source text NOT NULL CHECK(source IN ('manual','quick','followup')), draft_id uuid,
 currency text NOT NULL CHECK(currency IN ('CNY','USD','HKD')),
 quote_amount numeric(18,2) CHECK(quote_amount>=0),
 deposit numeric(18,2) CHECK(deposit>=0), balance numeric(18,2) CHECK(balance>=0), settlement_due date,
 reminder text CHECK(reminder IN ('2h','1d','none')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz,
 UNIQUE(id,user_id), UNIQUE(user_id,draft_id),
 FOREIGN KEY(client_id,user_id) REFERENCES clients(id,user_id),
 FOREIGN KEY(draft_id,user_id) REFERENCES schedule_drafts(id,user_id)
);
CREATE INDEX schedule_time ON schedules(user_id,start_at,end_at) WHERE deleted_at IS NULL;
CREATE INDEX schedule_by_client ON schedules(user_id,client_id) WHERE client_id IS NOT NULL;
CREATE TABLE schedule_pricing_items(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users,
 schedule_id uuid NOT NULL, mode text NOT NULL CHECK(mode IN ('hourly','daily','per_event')),
 unit_price numeric(18,2) NOT NULL CHECK(unit_price>=0),
 quantity numeric(12,3) NOT NULL CHECK(quantity>0),
 amount numeric(18,2) NOT NULL CHECK(amount=unit_price*quantity),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id)
);
CREATE TABLE schedule_status_history(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users, schedule_id uuid NOT NULL,
 status text NOT NULL CHECK(status IN ('confirmed','pending','completed','cancelled')),
 start_at timestamptz NOT NULL, end_at timestamptz NOT NULL, request_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id)
);
CREATE TRIGGER history_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON schedule_status_history FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TABLE availabilities(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users,
 start_at timestamptz NOT NULL,end_at timestamptz NOT NULL,notes text NOT NULL DEFAULT '',
 deleted_at timestamptz, CHECK(start_at<end_at), UNIQUE(id,user_id)
);
CREATE TABLE vacations(LIKE availabilities INCLUDING ALL);
ALTER TABLE vacations ADD FOREIGN KEY(user_id) REFERENCES users;
CREATE INDEX available_time ON availabilities(user_id,start_at,end_at) WHERE deleted_at IS NULL;
CREATE INDEX vacation_time ON vacations(user_id,start_at,end_at) WHERE deleted_at IS NULL;
CREATE TABLE business_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users,
 entity_id uuid NOT NULL, action text NOT NULL, request_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER business_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON business_events FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
