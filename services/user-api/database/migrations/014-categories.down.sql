LOCK TABLE user_category_settings,accounting_categories IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM user_category_settings) OR EXISTS(SELECT FROM accounting_categories WHERE builtin IS NOT NULL) THEN
  RAISE EXCEPTION 'rollback refused: category preferences exist';
 END IF;
END $$;
DROP TABLE user_category_settings;
DROP INDEX accounting_builtin;
ALTER TABLE accounting_categories DROP COLUMN builtin;
