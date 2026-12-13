LOCK TABLE feature_flag_rules IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF EXISTS(SELECT FROM feature_flag_rules WHERE audience<>'legacy') THEN
    RAISE EXCEPTION 'Rollback refused: V3 rollout history must remain isolated';
  END IF;
END
$guard$;
DROP INDEX flag_audience_latest;
ALTER TABLE feature_flag_rules DROP COLUMN audience;
