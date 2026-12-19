-- Hold new referral rewards in the same reviewed state as sign-up bonuses.
-- Credits remain visible in the ledger/portfolio but are not spendable until
-- a Super Admin approves them. Existing auto-approved referral rewards remain
-- approved (the prior release decision is preserved).
CREATE OR REPLACE VIEW ledger_spendable_balances AS
 SELECT b.id,b.user_id,b.kind,b.asset,(-b.debit_units::numeric)::text AS total_units,
 coalesce(h.units,0)::text AS reserved_units,
 (-b.debit_units::numeric-coalesce(h.units,0)-coalesce(l.units,0))::text AS available_units
 FROM ledger_account_balances b
 LEFT JOIN (
  SELECT account_id,sum(units) AS units FROM fund_reservation_states WHERE state='held' GROUP BY account_id
 ) h ON h.account_id=b.id
 LEFT JOIN (
  SELECT c.user_id,c.asset,sum(c.units) AS units FROM promotion_reward_credits c
  JOIN promotion_rewards r ON r.id=c.reward_id
  LEFT JOIN promotion_decisions d ON d.reward_id=r.id
  LEFT JOIN promotion_reward_reversals v ON v.reward_id=r.id
  WHERE d.reward_id IS NULL AND v.reward_id IS NULL GROUP BY c.user_id,c.asset
 ) l ON l.user_id=b.user_id AND l.asset=b.asset
 WHERE b.kind='customer_liability';
REVOKE ALL ON ledger_spendable_balances FROM PUBLIC;

-- First qualifying settled production deposit credits referral rewards, but
-- creates no automatic approval decision. They remain held until review.
CREATE OR REPLACE FUNCTION promotion_first_deposit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ref promotion_referrals%ROWTYPE; settings promotion_settings%ROWTYPE; referrer_reward uuid; invitee_reward uuid;
BEGIN
 IF NEW.environment<>'production' OR OLD.credited_journal_id IS NOT NULL OR NEW.credited_journal_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO ref FROM promotion_referrals WHERE invitee_id=NEW.user_id FOR UPDATE;
 IF NOT FOUND OR ref.first_deposit_id IS NOT NULL THEN RETURN NEW; END IF;
 UPDATE promotion_referrals SET first_deposit_id=NEW.id WHERE invitee_id=NEW.user_id;
 SELECT * INTO settings FROM promotion_settings WHERE singleton=true;
 IF settings.referral_enabled THEN
  INSERT INTO promotion_rewards(kind,subject_id,user_id,amount_cents,funding_id) VALUES
   ('referrer',ref.invitee_id,ref.referrer_id,settings.referral_amount_cents,NEW.id)
  ON CONFLICT DO NOTHING RETURNING id INTO referrer_reward;
  IF referrer_reward IS NOT NULL THEN PERFORM promotion_post_credit(referrer_reward); END IF;
  INSERT INTO promotion_rewards(kind,subject_id,user_id,amount_cents,funding_id) VALUES
   ('invitee',ref.invitee_id,ref.invitee_id,settings.referral_amount_cents,NEW.id)
  ON CONFLICT DO NOTHING RETURNING id INTO invitee_reward;
  IF invitee_reward IS NOT NULL THEN PERFORM promotion_post_credit(invitee_reward); END IF;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS promotion_qualifying_deposit ON funding_requests;
CREATE TRIGGER promotion_qualifying_deposit AFTER UPDATE OF credited_journal_id ON funding_requests FOR EACH ROW EXECUTE FUNCTION promotion_first_deposit();
