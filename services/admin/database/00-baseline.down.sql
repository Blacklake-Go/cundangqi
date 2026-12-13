-- Existing business tables are outside Admin rollback. Empty bootstrap databases can be discarded as a unit.
DO $$ BEGIN RAISE EXCEPTION 'Cannot remove shared business baseline'; END $$;
