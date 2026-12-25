-- Each converted cost line owns its transaction. events.converted_transaction_id
-- stays for events converted earlier into a single total.
ALTER TABLE events ADD COLUMN converted_at TIMESTAMPTZ;
ALTER TABLE event_items ADD COLUMN transaction_id UUID UNIQUE REFERENCES transactions(id) ON DELETE SET NULL;
