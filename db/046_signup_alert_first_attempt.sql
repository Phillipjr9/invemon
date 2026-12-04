-- Signup alerts may wait in the outbox behind a backlog. Their retry safety
-- window starts when the first delivery is attempted, not when they were queued.
ALTER TABLE email_outbox ADD COLUMN IF NOT EXISTS first_attempt_at timestamptz;
-- Existing attempted rows predate this field; conservatively retain their old
-- expiry boundary rather than risk replay after the provider's dedupe window.
UPDATE email_outbox SET first_attempt_at=created_at WHERE attempts>0 AND first_attempt_at IS NULL;
