-- Keep a durable queue of account creations without replaying historical backfills.
CREATE TABLE IF NOT EXISTS signup_alert_state (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 enabled_since timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO signup_alert_state(id) VALUES(true) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS signup_alert_jobs (
 notification_id uuid PRIMARY KEY REFERENCES admin_notifications(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS signup_alert_jobs_pending_idx ON signup_alert_jobs(created_at,notification_id) WHERE processed_at IS NULL;
CREATE OR REPLACE FUNCTION record_signup_alert_job() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.kind='signup' AND NEW.created_at >= (SELECT enabled_since FROM signup_alert_state WHERE id=true) THEN
  INSERT INTO signup_alert_jobs(notification_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS admin_notification_signup_alert ON admin_notifications;
CREATE TRIGGER admin_notification_signup_alert AFTER INSERT ON admin_notifications FOR EACH ROW EXECUTE FUNCTION record_signup_alert_job();
REVOKE ALL ON signup_alert_state,signup_alert_jobs FROM PUBLIC;
REVOKE ALL ON FUNCTION record_signup_alert_job() FROM PUBLIC;
