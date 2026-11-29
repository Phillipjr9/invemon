-- Google subjects, not email addresses, identify federated accounts. No implicit
-- email-based linking to existing accounts (including staff).
CREATE TABLE IF NOT EXISTS google_identities (
 subject text PRIMARY KEY CHECK(length(subject) BETWEEN 1 AND 255),
 user_id uuid NOT NULL UNIQUE REFERENCES app_users(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS google_auth_challenges (
 challenge_hash text PRIMARY KEY,
 nonce_hash text NOT NULL,
 expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS google_auth_challenges_expiry ON google_auth_challenges(expires_at);
