-- Supports newest-first journal browsing and the (created_at, id) keyset.
-- Substring searches may still scan many journals; monitor on large datasets.
CREATE INDEX IF NOT EXISTS ledger_journals_browser_order ON ledger_journals(created_at DESC,id DESC);
