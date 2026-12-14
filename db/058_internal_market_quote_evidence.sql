-- Persist the indicative market references used to calculate an internal quote.
-- These fields are evidence only; a quote is not a fill or proof of inventory.
ALTER TABLE execution_quotes ADD COLUMN IF NOT EXISTS market_provider text;
ALTER TABLE execution_quotes ADD COLUMN IF NOT EXISTS source_price_units numeric;
ALTER TABLE execution_quotes ADD COLUMN IF NOT EXISTS target_price_units numeric;
ALTER TABLE execution_quotes ADD COLUMN IF NOT EXISTS source_price_as_of timestamptz;
ALTER TABLE execution_quotes ADD COLUMN IF NOT EXISTS target_price_as_of timestamptz;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='execution_quotes_market_evidence_check') THEN
  ALTER TABLE execution_quotes ADD CONSTRAINT execution_quotes_market_evidence_check CHECK (
   (market_provider IS NULL AND source_price_units IS NULL AND target_price_units IS NULL AND source_price_as_of IS NULL AND target_price_as_of IS NULL)
   OR
   (market_provider='coinpaprika' AND source_price_units>0 AND target_price_units>0 AND source_price_as_of IS NOT NULL AND target_price_as_of IS NOT NULL)
  );
 END IF;
END $$;
