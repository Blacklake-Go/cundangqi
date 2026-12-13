ALTER TABLE accounting_categories ADD COLUMN builtin text;
CREATE UNIQUE INDEX accounting_builtin ON accounting_categories(user_id,kind,builtin) WHERE builtin IS NOT NULL;
CREATE TABLE user_category_settings (
 user_id uuid PRIMARY KEY REFERENCES users,
 revision uuid NOT NULL DEFAULT gen_random_uuid(),
 color jsonb NOT NULL CHECK(
  jsonb_typeof(color)='object'
  AND color ?& ARRAY['perform','live','host','shoot','notice','work','life','urgent']
  AND color - ARRAY['perform','live','host','shoot','notice','work','life','urgent'] = '{}'::jsonb
  AND NOT jsonb_path_exists(color,'$.* ? (@.type() != "string" || (@ != "primary" && @ != "success" && @ != "warning" && @ != "danger"))')
 ),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
