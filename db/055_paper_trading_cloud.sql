-- Cloud persistence for clearly labeled simulated trading only. This table is
-- never joined to the real ledger, cash balances, orders, or holdings.
CREATE TABLE IF NOT EXISTS paper_trading_accounts (
 user_id uuid PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 account jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
