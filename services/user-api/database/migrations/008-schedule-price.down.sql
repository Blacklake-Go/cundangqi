LOCK TABLE schedule_pricing_items IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM schedule_pricing_items WHERE line_kind<>'base') THEN RAISE EXCEPTION 'rollback refused: supplemental prices'; END IF;
END $$;
DROP INDEX single_base_quote;
ALTER TABLE schedule_pricing_items DROP COLUMN line_kind;
