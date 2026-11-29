-- Preserve signup evidence; append explicit post-signup acceptance per version.
CREATE TABLE IF NOT EXISTS account_policy_acceptances (
 user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 policy_version text NOT NULL,
 policy_digest text NOT NULL,
 terms_accepted boolean NOT NULL CHECK(terms_accepted),
 privacy_acknowledged boolean NOT NULL CHECK(privacy_acknowledged),
 risk_acknowledged boolean NOT NULL CHECK(risk_acknowledged),
 adult_confirmed boolean NOT NULL CHECK(adult_confirmed),
 source text NOT NULL CHECK(source='account'),
 accepted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,policy_version),
 FOREIGN KEY(policy_version,policy_digest) REFERENCES legal_policy_bundles(version,digest)
);
DROP TRIGGER IF EXISTS account_policy_acceptance_immutable ON account_policy_acceptances;
CREATE TRIGGER account_policy_acceptance_immutable BEFORE UPDATE OR TRUNCATE ON account_policy_acceptances FOR EACH STATEMENT EXECUTE FUNCTION legal_evidence_immutable();
-- Direct DELETE is blocked; account deletion may cascade under the retention rules.
CREATE OR REPLACE FUNCTION policy_acceptance_delete_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF pg_trigger_depth()<=1 THEN RAISE EXCEPTION 'Legal evidence is immutable'; END IF;
 RETURN OLD;
END; $$;
DROP TRIGGER IF EXISTS account_policy_acceptance_delete_guard ON account_policy_acceptances;
CREATE TRIGGER account_policy_acceptance_delete_guard BEFORE DELETE ON account_policy_acceptances FOR EACH ROW EXECUTE FUNCTION policy_acceptance_delete_guard();
REVOKE ALL ON account_policy_acceptances FROM PUBLIC;
