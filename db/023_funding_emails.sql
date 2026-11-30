-- Only new persisted production events; no historical email backfill.
ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_type_check CHECK(type IN ('welcome','sign_in','password_changed','support_received','workspace_saved','preview','trade_settled','withdrawal_requested','withdrawal_reviewing','withdrawal_approved','withdrawal_rejected','withdrawal_cancelled','deposit_credited','payment_failed','payment_expired','admin_balance_adjusted','admin_access_changed','admin_account_created','admin_setup_requested','admin_account_updated','secure_message','account_notice','admin_signup_alert','promotion_reward_pending','promotion_reward_approved','promotion_reward_rejected','withdrawal_sent','withdrawal_completed','withdrawal_failed','withdrawal_refunded'));
CREATE OR REPLACE FUNCTION enqueue_funding_email() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_type text;
BEGIN
 IF NEW.environment<>'production' THEN RETURN NEW; END IF;
 IF OLD.credited_journal_id IS NULL AND NEW.credited_journal_id IS NOT NULL THEN
  event_type:='deposit_credited';
 ELSIF NEW.credited_journal_id IS NULL AND NEW.provider_status IN ('failed','expired') AND NEW.provider_status IS DISTINCT FROM OLD.provider_status THEN
  event_type:='payment_'||NEW.provider_status;
 ELSE RETURN NEW;
 END IF;
 INSERT INTO email_outbox(id,user_id,event_key,type,payload)
 VALUES(gen_random_uuid(),NEW.user_id,'funding:'||NEW.id::text||':'||event_type,event_type,jsonb_build_object('reference',NEW.id::text,'occurredAt',clock_timestamp()))
 ON CONFLICT(event_key) DO NOTHING;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS funding_email ON funding_requests;
CREATE TRIGGER funding_email AFTER UPDATE ON funding_requests FOR EACH ROW EXECUTE FUNCTION enqueue_funding_email();
