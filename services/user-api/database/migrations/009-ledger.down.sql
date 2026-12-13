LOCK TABLE transactions,accounting_categories,financial_adjustments,financial_adjustment_decisions,
 transaction_reversals,payment_records,financial_audit_events IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM transactions) OR EXISTS(SELECT FROM financial_adjustments)
    OR EXISTS(SELECT FROM financial_audit_events) OR EXISTS(SELECT FROM accounting_categories) THEN
   RAISE EXCEPTION 'rollback refused: financial data';
 END IF;
END $$;
DROP TRIGGER financial_schedule_protection ON schedules;
DROP FUNCTION guard_financial_schedule();
DROP VIEW settlement_records,ledger_entries;
DROP TABLE financial_adjustment_decisions,financial_adjustments,financial_audit_events,
 transaction_reversals,payment_records,transactions,accounting_categories;
DROP FUNCTION confirm_adjustment_scope();
