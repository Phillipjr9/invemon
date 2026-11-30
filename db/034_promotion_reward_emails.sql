-- Queue account-status notices atomically with reward creation and decisions.
-- The financial credit path already depends on promotion reward creation;
-- this also means an outbox insert failure rolls back that transaction.
-- Earlier migration CHECK lists include these types so the complete runner can
-- be safely reapplied when these messages are already in the outbox.
ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_type_check CHECK(type IN ('welcome','sign_in','password_changed','support_received','workspace_saved','preview','trade_settled','withdrawal_requested','withdrawal_reviewing','withdrawal_approved','withdrawal_rejected','withdrawal_cancelled','deposit_credited','payment_failed','payment_expired','admin_balance_adjusted','admin_access_changed','admin_account_created','admin_setup_requested','admin_account_updated','secure_message','account_notice','admin_signup_alert','promotion_reward_pending','promotion_reward_approved','promotion_reward_rejected','withdrawal_sent','withdrawal_completed','withdrawal_failed','withdrawal_refunded'));

CREATE OR REPLACE FUNCTION enqueue_promotion_reward_email() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE reward promotion_rewards%ROWTYPE; event_type text;
BEGIN
 IF TG_TABLE_NAME='promotion_rewards' THEN
  reward:=NEW; event_type:='promotion_reward_pending';
 ELSE
  SELECT * INTO reward FROM promotion_rewards WHERE id=NEW.reward_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Promotion reward not found'; END IF;
  event_type:='promotion_reward_'||NEW.decision;
 END IF;
 INSERT INTO email_outbox(id,user_id,event_key,type,payload)
 VALUES(gen_random_uuid(),reward.user_id,'promotion:'||reward.id::text||':'||event_type,event_type,
  jsonb_build_object('reference',reward.id::text,'occurredAt',clock_timestamp(),'amountCents',reward.amount_cents::text,'rewardKind',reward.kind))
 ON CONFLICT(event_key) DO NOTHING;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS promotion_reward_pending_email ON promotion_rewards;
CREATE TRIGGER promotion_reward_pending_email AFTER INSERT ON promotion_rewards FOR EACH ROW EXECUTE FUNCTION enqueue_promotion_reward_email();
DROP TRIGGER IF EXISTS promotion_reward_decision_email ON promotion_decisions;
CREATE TRIGGER promotion_reward_decision_email AFTER INSERT ON promotion_decisions FOR EACH ROW EXECUTE FUNCTION enqueue_promotion_reward_email();
REVOKE ALL ON FUNCTION enqueue_promotion_reward_email() FROM PUBLIC;
