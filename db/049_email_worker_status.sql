-- Bounded, best-effort operational metadata; no credentials or email payloads.
CREATE TABLE IF NOT EXISTS email_worker_status (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 completed_at timestamptz NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('completed','not_configured','error')),
 accepted integer CHECK(accepted BETWEEN 0 AND 3),
 failed integer CHECK(failed BETWEEN 0 AND 3),
 skipped integer CHECK(skipped BETWEEN 0 AND 3)
);
REVOKE ALL ON email_worker_status FROM PUBLIC;
