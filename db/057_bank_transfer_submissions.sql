CREATE TABLE IF NOT EXISTS bank_transfer_submissions (
 id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES app_users(id),method text NOT NULL CHECK(method IN ('ach','wire')),
 amount_usd numeric(18,2) NOT NULL CHECK(amount_usd>0),transfer_date date NOT NULL,bank_reference text NOT NULL CHECK(length(bank_reference) BETWEEN 1 AND 120),
 proof_mime text NOT NULL CHECK(proof_mime IN ('image/jpeg','application/pdf')),proof_name text NOT NULL CHECK(length(proof_name) BETWEEN 1 AND 160),
 proof_nonce text NOT NULL,proof_tag text NOT NULL,proof_ciphertext bytea NOT NULL CHECK(octet_length(proof_ciphertext)<=2100000),
 status text NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','under_review','confirmed','rejected','credited')),admin_note text,
 confirmed_at timestamptz,credited_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((status IN ('confirmed','credited') AND confirmed_at IS NOT NULL) OR status NOT IN ('confirmed','credited'))
);
CREATE INDEX IF NOT EXISTS bank_transfer_submissions_user_idx ON bank_transfer_submissions(user_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS bank_transfer_submissions_review_idx ON bank_transfer_submissions(status,created_at DESC);
