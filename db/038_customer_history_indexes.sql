-- Owner-scoped keyset history. The migration runner uses a transaction; assess
-- locking and runtime on a production-sized copy before applying in production.
CREATE INDEX IF NOT EXISTS customer_funding_history_idx ON funding_requests(user_id,created_at DESC,id DESC) WHERE environment='production';
CREATE INDEX IF NOT EXISTS customer_withdrawal_history_idx ON withdrawal_requests(user_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS customer_trade_history_idx ON dealer_trades(user_id,created_at DESC,quote_id DESC);
