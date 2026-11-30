-- A typed Day Book entry can be corrected. Who changed it last, and when, is
-- kept on the row and shown next to it.
ALTER TABLE money_entries ADD COLUMN edited_by_name TEXT NOT NULL DEFAULT '';
ALTER TABLE money_entries ADD COLUMN edited_at TEXT;
