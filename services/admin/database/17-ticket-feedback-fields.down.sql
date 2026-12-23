ALTER TABLE support_tickets
  DROP COLUMN IF EXISTS client_meta,
  DROP COLUMN IF EXISTS client_source,
  DROP COLUMN IF EXISTS description,
  DROP COLUMN IF EXISTS category;
