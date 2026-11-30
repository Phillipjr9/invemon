-- Indexes for cursor-paginated administration queues. These do not alter
-- financial state. The migration runner applies them inside its transaction;
-- evaluate locking and duration on an isolated production-sized copy first.
CREATE INDEX IF NOT EXISTS admin_withdrawal_queue_idx ON fund_reservations(purpose,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS admin_deposit_queue_idx ON funding_requests(environment,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS admin_execution_queue_idx ON execution_orders(created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS admin_reward_queue_idx ON promotion_rewards(created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS admin_delivery_queue_idx ON email_outbox(created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS admin_delivery_status_queue_idx ON email_outbox(status,created_at DESC,id DESC);
