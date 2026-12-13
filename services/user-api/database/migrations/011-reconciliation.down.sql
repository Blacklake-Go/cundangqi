LOCK TABLE reconciliation_statements,reconciliation_items,reconciliation_differences IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM reconciliation_statements) OR EXISTS(SELECT FROM reconciliation_differences) THEN RAISE EXCEPTION 'rollback refused: reconciliation history'; END IF;
END $$;
DROP TABLE reconciliation_items,reconciliation_statements,reconciliation_differences;
