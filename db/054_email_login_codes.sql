-- Short-lived, one-use email OTP challenges for password sign-in.
CREATE TABLE IF NOT EXISTS email_login_codes (
 user_id uuid PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
 code_hash text NOT NULL,
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0 AND attempts<=5),
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_login_codes_expiry_idx ON email_login_codes(expires_at);
