-- Audit sensitive destination disclosures independently of payout preparation.
CREATE TABLE IF NOT EXISTS withdrawal_destination_review_accesses (
 id uuid PRIMARY KEY,
 withdrawal_id uuid NOT NULL REFERENCES withdrawal_requests(id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS withdrawal_destination_review_accesses_request ON withdrawal_destination_review_accesses(withdrawal_id,created_at DESC);
DROP TRIGGER IF EXISTS withdrawal_destination_review_accesses_immutable ON withdrawal_destination_review_accesses;
CREATE TRIGGER withdrawal_destination_review_accesses_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON withdrawal_destination_review_accesses FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
REVOKE ALL ON withdrawal_destination_review_accesses FROM PUBLIC;
