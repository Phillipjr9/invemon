-- Withdrawable promotional credits: $1,000 signup (locked until Super Admin
-- approval) and $250 referral per person (auto-approved, withdrawable on
-- credit). Both programs are activated for untouched installs; Super Admin
-- can turn either off later via promotion_configure (revision-checked).
-- Signup credits post to the USD ledger immediately but are excluded from
-- spendable availability until approved. Referral credits post on the first
-- qualifying production deposit and are immediately spendable.
-- Rejection of a credited reward posts an exact reversal journal.

-- Raise the referral cap so $250 is representable (was $150). Migration 033
-- reasserts its older $150 CHECK when the runner reapplies every file, so this
-- block must always remove and replace that exact constraint.
ALTER TABLE promotion_settings DROP CONSTRAINT IF EXISTS promotion_settings_referral_amount_check;
ALTER TABLE promotion_settings ADD CONSTRAINT promotion_settings_referral_amount_check CHECK(referral_amount_cents BETWEEN 1 AND 100000000);
ALTER TABLE promotion_settings ALTER COLUMN referral_amount_cents SET DEFAULT 25000;
ALTER TABLE promotion_setting_events ALTER COLUMN referral_amount_cents SET DEFAULT 25000;

-- Activate both programs at $1,000 / $250 only where settings were never
-- configured through the audited path (revision 1). Later Super Admin edits
-- (revision > 1), including disabling either program, are preserved when the
-- runner reapplies this file.
UPDATE promotion_settings SET signup_enabled=true, referral_enabled=true, signup_amount_cents=100000, referral_amount_cents=25000
WHERE singleton=true AND revision=1;

-- System auto-approvals (referral) have no human actor.
ALTER TABLE promotion_decisions ALTER COLUMN actor_id DROP NOT NULL;

CREATE TABLE IF NOT EXISTS promotion_funding_accounts (
 asset text PRIMARY KEY REFERENCES ledger_assets(code),
 account_id uuid NOT NULL UNIQUE REFERENCES ledger_accounts(id)
);
CREATE TABLE IF NOT EXISTS promotion_reward_credits (
 reward_id uuid PRIMARY KEY REFERENCES promotion_rewards(id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 asset text NOT NULL REFERENCES ledger_assets(code),
 units numeric NOT NULL CHECK(units>0 AND units=trunc(units) AND units<1e38),
 journal_id uuid NOT NULL UNIQUE REFERENCES ledger_journals(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS promotion_reward_credits_owner ON promotion_reward_credits(user_id,asset);
-- Referral credits are auto-approved, so a later clawback (for example a
-- refunded qualifying deposit) is recorded here rather than as a second
-- promotion_decisions row, which stays immutable and single-entry.
CREATE TABLE IF NOT EXISTS promotion_reward_reversals (
 reward_id uuid PRIMARY KEY REFERENCES promotion_rewards(id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),
 journal_id uuid REFERENCES ledger_journals(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS promotion_funding_accounts_immutable ON promotion_funding_accounts;
CREATE TRIGGER promotion_funding_accounts_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON promotion_funding_accounts FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
DROP TRIGGER IF EXISTS promotion_reward_credits_immutable ON promotion_reward_credits;
CREATE TRIGGER promotion_reward_credits_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON promotion_reward_credits FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
DROP TRIGGER IF EXISTS promotion_reward_reversals_immutable ON promotion_reward_reversals;
CREATE TRIGGER promotion_reward_reversals_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON promotion_reward_reversals FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
REVOKE ALL ON promotion_funding_accounts,promotion_reward_credits,promotion_reward_reversals FROM PUBLIC;

-- Post the ledger credit for a reward exactly once. Idempotent: a second
-- call for an already-credited reward returns without posting again.
CREATE OR REPLACE FUNCTION promotion_post_credit(p_reward uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE reward promotion_rewards%ROWTYPE; clearing_account uuid; customer_account uuid; journal uuid;
BEGIN
 SELECT * INTO reward FROM promotion_rewards WHERE id=p_reward FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward not found' USING ERRCODE='P0002'; END IF;
 IF EXISTS(SELECT 1 FROM promotion_reward_credits WHERE reward_id=p_reward) THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM ledger_assets WHERE code='USD' AND decimals=2) THEN RAISE EXCEPTION 'USD ledger asset unavailable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('promotion-funding-asset:USD',0));
 SELECT account_id INTO clearing_account FROM promotion_funding_accounts WHERE asset='USD';
 IF clearing_account IS NULL THEN
  clearing_account:=gen_random_uuid();
  INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES(clearing_account,'USD','clearing',NULL);
  INSERT INTO promotion_funding_accounts VALUES('USD',clearing_account);
 END IF;
 INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES(gen_random_uuid(),'USD','customer_liability',reward.user_id) ON CONFLICT DO NOTHING;
 SELECT id INTO STRICT customer_account FROM ledger_accounts WHERE user_id=reward.user_id AND asset='USD' AND kind='customer_liability';
 PERFORM lock_customer_funds(customer_account);
 journal:=ledger_post(gen_random_uuid(),'promotion-credit:'||p_reward::text,'promotion-credit:'||p_reward::text,
  jsonb_build_array(jsonb_build_object('accountId',clearing_account,'asset','USD','units',reward.amount_cents::text),
   jsonb_build_object('accountId',customer_account,'asset','USD','units','-'||reward.amount_cents::text)),NULL);
 INSERT INTO promotion_reward_credits(reward_id,user_id,asset,units,journal_id) VALUES(p_reward,reward.user_id,'USD',reward.amount_cents,journal);
END; $$;
REVOKE ALL ON FUNCTION promotion_post_credit(uuid) FROM PUBLIC;

-- Reverse a credited reward exactly once. No-op when the reward was never
-- credited or was already reversed. Fails closed if the customer no longer
-- holds the funds (the ledger commitment guard rejects a negative balance).
CREATE OR REPLACE FUNCTION promotion_reverse_credit(p_reward uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE credit promotion_reward_credits%ROWTYPE; clearing_account uuid; customer_account uuid;
BEGIN
 SELECT * INTO credit FROM promotion_reward_credits WHERE reward_id=p_reward FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM ledger_journals WHERE reverses=credit.journal_id) THEN RETURN; END IF;
 SELECT account_id INTO clearing_account FROM promotion_funding_accounts WHERE asset=credit.asset;
 IF clearing_account IS NULL THEN RAISE EXCEPTION 'Promotion funding account unavailable'; END IF;
 SELECT id INTO STRICT customer_account FROM ledger_accounts WHERE user_id=credit.user_id AND asset=credit.asset AND kind='customer_liability';
 PERFORM lock_customer_funds(customer_account);
 PERFORM ledger_post(gen_random_uuid(),'promotion-reversal:'||p_reward::text,'promotion-reversal:'||p_reward::text,
  jsonb_build_array(jsonb_build_object('accountId',clearing_account,'asset',credit.asset,'units',(-credit.units)::text),
   jsonb_build_object('accountId',customer_account,'asset',credit.asset,'units',credit.units::text)),credit.journal_id);
END; $$;
REVOKE ALL ON FUNCTION promotion_reverse_credit(uuid) FROM PUBLIC;

-- Spendable availability excludes pending signup credits. Total still
-- includes them (visible in the portfolio); reserved and locked are both
-- excluded from available, so withdrawals, trades and admin debits cannot
-- spend a locked bonus. Approval (decision insert) unlocks; rejection
-- reverses the credit.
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
  WHERE r.kind='signup' AND d.reward_id IS NULL GROUP BY c.user_id,c.asset
 ) l ON l.user_id=b.user_id AND l.asset=b.asset
 WHERE b.kind='customer_liability';
REVOKE ALL ON ledger_spendable_balances FROM PUBLIC;

-- Signup: credit the ledger immediately (locked until approval).
CREATE OR REPLACE FUNCTION promotion_register(p_user uuid,p_code uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE settings promotion_settings%ROWTYPE; referrer uuid; new_reward uuid;
BEGIN
 SELECT * INTO settings FROM promotion_settings WHERE singleton=true;
 IF NOT FOUND THEN RAISE EXCEPTION 'Promotion configuration unavailable'; END IF;
 IF settings.signup_enabled THEN
  INSERT INTO promotion_rewards(kind,subject_id,user_id,amount_cents) VALUES('signup',p_user,p_user,settings.signup_amount_cents) ON CONFLICT DO NOTHING RETURNING id INTO new_reward;
  IF new_reward IS NOT NULL THEN PERFORM promotion_post_credit(new_reward); END IF;
 END IF;
 IF p_code IS NOT NULL THEN
  IF NOT settings.referral_enabled THEN RAISE EXCEPTION 'Referral program is not enabled' USING ERRCODE='22023'; END IF;
  SELECT c.user_id INTO referrer FROM promotion_codes c JOIN app_users u ON u.id=c.user_id WHERE c.code=p_code AND u.access_status='active';
  IF referrer IS NULL OR referrer=p_user THEN RAISE EXCEPTION 'Invalid referral code' USING ERRCODE='22023'; END IF;
  INSERT INTO promotion_referrals(invitee_id,referrer_id) VALUES(p_user,referrer);
 END IF;
END; $$;
REVOKE ALL ON FUNCTION promotion_register(uuid,uuid) FROM PUBLIC;

-- Referral: credit both parties on the first qualifying deposit and
-- auto-approve so the credits are immediately withdrawable.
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
  IF referrer_reward IS NOT NULL THEN
   PERFORM promotion_post_credit(referrer_reward);
   INSERT INTO promotion_decisions(reward_id,actor_id,decision,note) VALUES(referrer_reward,NULL,'approved','Auto-approved referral credit') ON CONFLICT DO NOTHING;
  END IF;
  INSERT INTO promotion_rewards(kind,subject_id,user_id,amount_cents,funding_id) VALUES
   ('invitee',ref.invitee_id,ref.invitee_id,settings.referral_amount_cents,NEW.id)
  ON CONFLICT DO NOTHING RETURNING id INTO invitee_reward;
  IF invitee_reward IS NOT NULL THEN
   PERFORM promotion_post_credit(invitee_reward);
   INSERT INTO promotion_decisions(reward_id,actor_id,decision,note) VALUES(invitee_reward,NULL,'approved','Auto-approved referral credit') ON CONFLICT DO NOTHING;
  END IF;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS promotion_qualifying_deposit ON funding_requests;
CREATE TRIGGER promotion_qualifying_deposit AFTER UPDATE OF credited_journal_id ON funding_requests FOR EACH ROW EXECUTE FUNCTION promotion_first_deposit();

-- Admin decision: approval unlocks (and credits legacy rewards that have
-- no journal yet); rejection reverses any credited amount.
CREATE OR REPLACE FUNCTION promotion_decide(p_reward uuid,p_actor uuid,p_decision text,p_note text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE reward promotion_rewards%ROWTYPE; previous promotion_decisions%ROWTYPE; eligible boolean;
BEGIN
 IF p_decision NOT IN ('approved','rejected') OR length(trim(p_note)) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
 SELECT * INTO reward FROM promotion_rewards WHERE id=p_reward FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward not found' USING ERRCODE='P0002'; END IF;
 SELECT * INTO previous FROM promotion_decisions WHERE reward_id=p_reward;
 IF FOUND THEN
  IF previous.decision=p_decision AND previous.actor_id=p_actor AND previous.note=p_note THEN RETURN; END IF;
  -- Auto-approved referral credits can later be clawed back. The reversal is
  -- recorded separately because decisions are immutable single entries.
  IF previous.decision='approved' AND previous.actor_id IS NULL AND p_decision='rejected' THEN
   IF EXISTS(SELECT 1 FROM promotion_reward_reversals WHERE reward_id=p_reward) THEN RAISE EXCEPTION 'Reward was already reversed' USING ERRCODE='40001'; END IF;
   IF NOT EXISTS(SELECT 1 FROM promotion_reward_credits WHERE reward_id=p_reward) THEN RAISE EXCEPTION 'Reward has no credited funds to reverse' USING ERRCODE='22023'; END IF;
   INSERT INTO promotion_reward_reversals(reward_id,actor_id,reason) VALUES(p_reward,p_actor,trim(p_note));
   PERFORM promotion_reverse_credit(p_reward);
   INSERT INTO email_outbox(id,user_id,event_key,type,payload)
   VALUES(gen_random_uuid(),reward.user_id,'promotion:'||p_reward::text||':reversal','promotion_reward_rejected',
    jsonb_build_object('reference',p_reward::text,'occurredAt',clock_timestamp(),'amountCents',reward.amount_cents::text,'rewardKind',reward.kind))
   ON CONFLICT(event_key) DO NOTHING;
   RETURN;
  END IF;
  RAISE EXCEPTION 'Reward already reviewed' USING ERRCODE='40001';
 END IF;
 IF p_decision='approved' THEN
  SELECT EXISTS(SELECT 1 FROM app_users WHERE id=reward.user_id AND email_verified_at IS NOT NULL AND access_status='active') INTO eligible;
  IF NOT eligible THEN RAISE EXCEPTION 'Recipient must be active and email verified' USING ERRCODE='22023'; END IF;
  IF reward.funding_id IS NOT NULL THEN
   PERFORM 1 FROM funding_requests f WHERE f.id=reward.funding_id AND f.environment='production' AND f.credited_journal_id IS NOT NULL AND f.provider_status='finished' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Qualifying deposit is no longer eligible' USING ERRCODE='22023'; END IF;
  END IF;
 END IF;
 INSERT INTO promotion_decisions(reward_id,actor_id,decision,note) VALUES(p_reward,p_actor,p_decision,p_note);
 IF p_decision='approved' THEN PERFORM promotion_post_credit(p_reward); END IF;
 IF p_decision='rejected' THEN PERFORM promotion_reverse_credit(p_reward); END IF;
END; $$;
REVOKE ALL ON FUNCTION promotion_decide(uuid,uuid,text,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION promotion_configure(p_actor uuid,p_revision integer,p_signup boolean,p_referral boolean,p_signup_cents bigint,p_referral_cents bigint) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE next_revision integer;
BEGIN
 IF p_signup_cents IS NULL OR p_referral_cents IS NULL OR p_signup_cents NOT BETWEEN 1 AND 100000000 OR p_referral_cents NOT BETWEEN 1 AND 100000000 THEN RAISE EXCEPTION 'Invalid promotion amounts' USING ERRCODE='22023'; END IF;
 UPDATE promotion_settings SET signup_enabled=p_signup,referral_enabled=p_referral,signup_amount_cents=p_signup_cents,referral_amount_cents=p_referral_cents,revision=revision+1,updated_by=p_actor,updated_at=now()
 WHERE singleton=true AND revision=p_revision RETURNING revision INTO next_revision;
 IF NOT FOUND THEN RAISE EXCEPTION 'Promotion settings changed' USING ERRCODE='40001'; END IF;
 INSERT INTO promotion_setting_events(actor_id,signup_enabled,referral_enabled,signup_amount_cents,referral_amount_cents,revision) VALUES(p_actor,p_signup,p_referral,p_signup_cents,p_referral_cents,next_revision);
 RETURN next_revision;
END; $$;
REVOKE ALL ON FUNCTION promotion_configure(uuid,integer,boolean,boolean,bigint,bigint) FROM PUBLIC;

-- Label bonus journals in the customer timeline (039 projection).
CREATE OR REPLACE VIEW customer_activity_events AS
 WITH owned AS (
 SELECT acc.user_id,e.journal_id,e.asset,(-sum(e.units))::text AS units,a.decimals
 FROM ledger_entries e JOIN ledger_accounts acc ON acc.id=e.account_id JOIN ledger_assets a ON a.code=e.asset
 WHERE acc.kind='customer_liability' GROUP BY acc.user_id,e.journal_id,e.asset,a.decimals
 )
 SELECT 'journal:'||j.id::text AS id,o.user_id,j.created_at,'accounting'::text AS kind,
 CASE WHEN EXISTS(SELECT 1 FROM promotion_reward_credits c WHERE c.journal_id=j.id) THEN 'Promotional bonus credited'
  WHEN j.reverses IS NOT NULL AND EXISTS(SELECT 1 FROM promotion_reward_credits c WHERE c.journal_id=j.reverses) THEN 'Promotional bonus reversed'
  WHEN EXISTS(SELECT 1 FROM admin_balance_adjustments aa WHERE aa.journal_id=j.id) THEN 'Manual balance update' WHEN j.reverses IS NULL THEN 'Accounting entry posted' ELSE 'Reversal entry posted' END AS title,
 CASE WHEN EXISTS(SELECT 1 FROM promotion_reward_credits c WHERE c.journal_id=j.id) THEN 'A promotional bonus was credited to your USD balance. Signup bonuses remain locked until administrator approval; referral bonuses are withdrawable on credit.'
  WHEN j.reverses IS NOT NULL AND EXISTS(SELECT 1 FROM promotion_reward_credits c WHERE c.journal_id=j.reverses) THEN 'A promotional bonus credit was reversed after review.'
  WHEN EXISTS(SELECT 1 FROM admin_balance_adjustments aa WHERE aa.journal_id=j.id) THEN 'Your ledger balance was manually updated. This is not a provider-confirmed deposit or payment.' ELSE 'Posted accounting change; not independent proof of settlement.' END::text AS description,
 j.id::text AS reference,'activity'::text AS destination,
 jsonb_agg(jsonb_build_object('asset',o.asset,'units',o.units,'decimals',o.decimals) ORDER BY o.asset) AS amounts
 FROM ledger_journals j JOIN owned o ON o.journal_id=j.id GROUP BY j.id,o.user_id,j.created_at,j.reverses
 UNION ALL
 SELECT 'withdrawal:'||w.id::text,w.user_id,w.created_at,'withdrawal_requested','Withdrawal requested',
 'Funds reserved for review. No payment has been sent.',w.id::text,'withdrawals',
 jsonb_build_array(jsonb_build_object('asset',w.asset,'units',r.units::text,'decimals',a.decimals))
 FROM withdrawal_requests w JOIN fund_reservations r ON r.id=w.id JOIN ledger_assets a ON a.code=w.asset
 UNION ALL
 SELECT 'review:'||e.id::text,w.user_id,e.created_at,'withdrawal_'||e.decision,
 CASE e.decision WHEN 'approved' THEN 'Withdrawal approved' WHEN 'rejected' THEN 'Withdrawal rejected' ELSE 'Withdrawal under review' END,
 CASE e.decision WHEN 'approved' THEN 'Funds remain reserved. Approval is not payment.' WHEN 'rejected' THEN 'Request rejected and reserved funds released.' ELSE 'Your request is under review.' END,
 w.id::text,'withdrawals','[]'::jsonb
 FROM admin_review_events e JOIN withdrawal_requests w ON w.id=e.reservation_id
 UNION ALL
 SELECT 'cancelled:'||w.id::text,w.user_id,e.created_at,'withdrawal_cancelled','Withdrawal cancelled',
 'Request cancelled and reserved funds released.',w.id::text,'withdrawals','[]'::jsonb
 FROM withdrawal_requests w JOIN fund_reservation_events e ON e.reservation_id=w.id
 WHERE e.state='released' AND e.reason='Customer cancelled withdrawal'
 UNION ALL
 SELECT 'admin:'||e.id::text,e.user_id,e.created_at,'admin_'||replace(e.action,'.','_'),
 CASE e.action WHEN 'user.create' THEN 'Account created' WHEN 'setup.send' THEN 'Setup links requested' ELSE 'Account access updated' END,
 CASE e.action WHEN 'user.create' THEN 'This account was created. Setup, verification and policy acceptance remain your responsibility.' WHEN 'setup.send' THEN 'Account setup links were requested. This does not confirm email delivery or a password change.' ELSE 'Your account access was updated. Existing sessions were signed out. Check your current access after signing in.' END,
 e.id::text,'activity','[]'::jsonb
 FROM staff_management_events e
 UNION ALL SELECT 'management:'||e.id::text,e.user_id,e.created_at,'account_update',
 CASE e.action WHEN 'profile.update' THEN 'Profile updated' WHEN 'access.set' THEN 'Account access updated' WHEN 'sessions.revoke' THEN 'Account sessions signed out' WHEN 'portfolio.create' THEN 'Investment portfolio created' ELSE 'Investment portfolio updated' END,
 CASE WHEN e.action LIKE 'portfolio.%' THEN 'Investment portfolio records were updated. This does not place trades, move funds or confirm investment performance.' ELSE 'Your account settings were updated. Contact support if you did not expect this change.' END,
 e.id::text,'activity','[]'::jsonb FROM customer_management_events e WHERE e.action<>'owner.set'
 UNION ALL SELECT 'communication:'||e.id::text,e.user_id,e.created_at,'communication',
 CASE WHEN e.action='notice.publish' THEN 'New account notice' ELSE 'New secure message' END,
 'Open Secure messages in your account Activity to review this update. Message content is not included in email.',
 e.id::text,'activity','[]'::jsonb FROM communication_events e
 WHERE e.payload->>'_staff'='true' AND (e.action IN ('thread.create','notice.publish') OR (e.action='message.send' AND e.payload->>'visibility'='public'))
 UNION ALL
 SELECT 'payout-sent:'||w.id::text,w.user_id,p.created_at,'withdrawal_sent',
 'Withdrawal recorded as sent',
 'A manual transfer was recorded as sent. Receipt has not been independently verified.',
 w.id::text,'withdrawals','[]'::jsonb
 FROM withdrawal_payout_records p JOIN withdrawal_requests w ON w.id=p.withdrawal_id
 UNION ALL
 SELECT 'payout-completed:'||w.id::text,w.user_id,p.created_at,'withdrawal_completed',
 'Withdrawal recorded as complete',
 'A manual transfer was recorded as complete. This is an operator report, not independent proof of receipt.',
 w.id::text,'withdrawals','[]'::jsonb
 FROM withdrawal_payout_completions p JOIN withdrawal_requests w ON w.id=p.withdrawal_id
 UNION ALL
 SELECT 'payout-failed:'||w.id::text,w.user_id,p.created_at,'withdrawal_failed',
 'Withdrawal unsuccessful',
 CASE WHEN p.unsent THEN 'A transfer was recorded as unsent. Open withdrawal history for the reason and release status.' ELSE 'A sent transfer was reported unsuccessful. Open withdrawal history for the reason and return status.' END,
 w.id::text,'withdrawals','[]'::jsonb
 FROM withdrawal_payout_failures p JOIN withdrawal_requests w ON w.id=p.withdrawal_id
 UNION ALL
 SELECT 'payout-refund:'||w.id::text,w.user_id,p.created_at,'withdrawal_refunded',
 CASE WHEN f.unsent THEN 'Withdrawal funds released' ELSE 'Withdrawal return recorded' END,
 CASE WHEN f.unsent THEN 'Funds reserved for the unsent withdrawal were released.' ELSE 'The full return was recorded and the corresponding ledger debit reversed. This is an operator report, not independent verification.' END,
 w.id::text,'withdrawals','[]'::jsonb
 FROM withdrawal_payout_refunds p JOIN withdrawal_payout_failures f ON f.withdrawal_id=p.withdrawal_id JOIN withdrawal_requests w ON w.id=p.withdrawal_id
 UNION ALL
 SELECT 'support:'||m.id::text,r.user_id,m.created_at,'support_update','Support conversation updated',
 'Open your support conversation to read the update. Message content is not shown in this notification.',
 r.id::text,'support','[]'::jsonb
 FROM support_messages m JOIN support_requests r ON r.id=m.request_id
 WHERE m.actor_role='staff' AND m.visibility='public';
REVOKE ALL ON customer_activity_events FROM PUBLIC;
