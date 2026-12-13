-- Amounts are positive decimal values. A reversal references its immutable source.
CREATE TABLE accounting_categories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users,
 kind text NOT NULL CHECK(kind IN ('income','expense')),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 60),
 position integer NOT NULL CHECK(position>=0),
 archived_at timestamptz,
 UNIQUE(user_id,kind,name), UNIQUE(id,user_id,kind)
);
CREATE TABLE transactions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users,
 schedule_id uuid,
 kind text NOT NULL CHECK(kind IN ('income','expense')),
 category_id uuid,
 category text NOT NULL CHECK(length(btrim(category)) BETWEEN 1 AND 60),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 240),
 amount numeric(18,2) NOT NULL CHECK(amount>0 AND amount<>'NaN'::numeric),
 currency text NOT NULL CHECK(currency IN ('CNY','USD','HKD')),
 occurred_at timestamptz NOT NULL,
 occurred_on date NOT NULL,
 method text NOT NULL CHECK(method IN ('bank','wechat','alipay','platform','agency','credit_card')),
 notes text NOT NULL DEFAULT '' CHECK(length(notes)<=5000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 idempotency_key uuid NOT NULL,
 UNIQUE(user_id,idempotency_key), UNIQUE(id,user_id), UNIQUE(id,user_id,schedule_id,kind),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id),
 FOREIGN KEY(category_id,user_id,kind) REFERENCES accounting_categories(id,user_id,kind)
);
CREATE INDEX transactions_period ON transactions(user_id,occurred_at DESC,id);
CREATE INDEX transactions_schedule ON transactions(user_id,schedule_id) WHERE schedule_id IS NOT NULL;

CREATE TABLE payment_records (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users,
 schedule_id uuid NOT NULL,
 transaction_id uuid NOT NULL UNIQUE,
 stage text NOT NULL CHECK(stage IN ('deposit','installment','final','other')),
 kind text GENERATED ALWAYS AS ('income') STORED,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(id,user_id),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id),
 FOREIGN KEY(transaction_id,user_id,schedule_id,kind) REFERENCES transactions(id,user_id,schedule_id,kind)
);
CREATE INDEX payment_schedule ON payment_records(user_id,schedule_id);
CREATE TABLE transaction_reversals(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users,
 transaction_id uuid NOT NULL UNIQUE,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(transaction_id,user_id) REFERENCES transactions(id,user_id)
);
CREATE TABLE financial_audit_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users,
 entity_id uuid NOT NULL,
 action text NOT NULL CHECK(length(btrim(action))>0),
 request_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX audit_finance_history ON financial_audit_events(user_id,entity_id,created_at);
CREATE TABLE financial_adjustments(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users,
 schedule_id uuid NOT NULL,
 reason text NOT NULL CHECK(reason IN ('tax','commission','overtime','instalment')),
 amount numeric(18,2) NOT NULL CHECK(amount>0 AND amount<>'NaN'::numeric),
 currency text NOT NULL CHECK(currency IN ('CNY','USD','HKD')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(schedule_id,user_id) REFERENCES schedules(id,user_id)
);
CREATE TABLE financial_adjustment_decisions(
 adjustment_id uuid PRIMARY KEY REFERENCES financial_adjustments,
 approval_id uuid NOT NULL UNIQUE REFERENCES admin_approval_decisions(approval_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE VIEW ledger_entries AS
 SELECT t.*, p.id payment_id,p.stage,r.id reversal_id,r.created_at reversed_at,r.reason reversal_reason
 FROM transactions t
 LEFT JOIN payment_records p ON (p.user_id,p.transaction_id)=(t.user_id,t.id)
 LEFT JOIN transaction_reversals r ON (r.user_id,r.transaction_id)=(t.user_id,t.id);
CREATE VIEW settlement_records AS
 SELECT s.user_id,s.id schedule_id,s.title,s.category,s.client_id,coalesce(c.name,s.client_name) client_name,s.status schedule_status,
   s.start_at,s.end_at,s.location,s.settlement_due,s.currency,s.quote_amount,s.quote_amount receivable,s.deposit,s.balance,
   payments.received,payments.deposit_received,payments.instalment_received,payments.final_received,
   adjustments.approved_adjustment,adjustments.pending_adjustments,
   s.quote_amount-payments.received-adjustments.approved_adjustment outstanding
 FROM schedules s LEFT JOIN clients c ON (c.id,c.user_id)=(s.client_id,s.user_id)
 CROSS JOIN LATERAL (
   SELECT coalesce(sum(amount),0.00) received,coalesce(sum(amount) FILTER(WHERE stage='deposit'),0.00) deposit_received,
    coalesce(sum(amount) FILTER(WHERE stage='installment'),0.00) instalment_received,
    coalesce(sum(amount) FILTER(WHERE stage='final'),0.00) final_received
   FROM ledger_entries l WHERE l.user_id=s.user_id AND l.schedule_id=s.id AND l.payment_id IS NOT NULL AND l.reversal_id IS NULL
 ) payments
 CROSS JOIN LATERAL (
   SELECT coalesce(sum(CASE WHEN a.reason='overtime' THEN -a.amount ELSE a.amount END)
    FILTER(WHERE d.decision='approved' AND a.reason<>'instalment'),0.00) approved_adjustment,
    count(*) FILTER(WHERE d.decision IS NULL)::int pending_adjustments
   FROM financial_adjustments a LEFT JOIN financial_adjustment_decisions f ON f.adjustment_id=a.id
   LEFT JOIN admin_approval_decisions d ON d.approval_id=f.approval_id
   WHERE a.user_id=s.user_id AND a.schedule_id=s.id AND a.currency=s.currency
 ) adjustments
 WHERE s.deleted_at IS NULL;

CREATE FUNCTION guard_financial_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.currency IS DISTINCT FROM OLD.currency OR NEW.quote_amount IS DISTINCT FROM OLD.quote_amount OR
    NEW.client_id IS DISTINCT FROM OLD.client_id OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
   IF EXISTS (SELECT FROM transactions WHERE user_id=OLD.user_id AND schedule_id=OLD.id)
      OR EXISTS (SELECT FROM financial_adjustments WHERE user_id=OLD.user_id AND schedule_id=OLD.id) THEN
     RAISE EXCEPTION 'schedule has financial history' USING ERRCODE='23514',CONSTRAINT='finance_schedule_immutable';
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER financial_schedule_protection BEFORE UPDATE ON schedules FOR EACH ROW EXECUTE FUNCTION guard_financial_schedule();
DO $$ DECLARE item text;
BEGIN
 FOREACH item IN ARRAY ARRAY['transactions','transaction_reversals','payment_records','financial_adjustments','financial_adjustment_decisions','financial_audit_events'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_change()',item);
 END LOOP;
END $$;

CREATE FUNCTION confirm_adjustment_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (
  SELECT FROM admin_approval_requests r JOIN admin_approval_decisions d ON d.approval_id=r.id
  WHERE r.id=NEW.approval_id AND r.module='finance' AND r.action='adjustment'
   AND r.resource_id=NEW.adjustment_id::text AND r.status='approved' AND d.decision='approved'
 ) THEN RAISE EXCEPTION 'Unapproved adjustment' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER approved_adjustment_scope BEFORE INSERT ON financial_adjustment_decisions
 FOR EACH ROW EXECUTE FUNCTION confirm_adjustment_scope();
