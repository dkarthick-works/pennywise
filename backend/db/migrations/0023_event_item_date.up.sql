-- Nullable: planned lines have no date yet, and lines saved before this have none.
-- The API requires a date once a line has an actual cost.
ALTER TABLE event_items ADD COLUMN txn_date DATE;
