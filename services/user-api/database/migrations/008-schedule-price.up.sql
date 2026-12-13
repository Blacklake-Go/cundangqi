-- The frozen create/edit forms carry one primary pricing line. Preserve room for extra line types.
ALTER TABLE schedule_pricing_items ADD COLUMN line_kind text NOT NULL DEFAULT 'base' CHECK(line_kind IN ('base','supplement'));
CREATE UNIQUE INDEX single_base_quote ON schedule_pricing_items(schedule_id,user_id) WHERE line_kind='base';
