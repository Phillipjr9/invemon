-- Promotional programs are configured by Super Admin and stored separately from
-- ledger cash. This migration installs them disabled; migration 041 activates the
-- $1,000 / $250 defaults, credits approved USD bonuses and enables auto-approved
-- referral credits. A recorded decision (approval) still gates every credit.
-- The referral cap matches 041 so the complete runner can be safely reapplied.
CREATE TABLE IF NOT EXISTS promotion_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 signup_enabled boolean NOT NULL DEFAULT false,
 referral_enabled boolean NOT NULL DEFAULT false,
 signup_amount_cents bigint NOT NULL DEFAULT 100000 CHECK(signup_amount_cents BETWEEN 1 AND 100000000),
 referral_amount_cents bigint NOT NULL DEFAULT 25000 CHECK(referral_amount_cents BETWEEN 1 AND 100000000),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_by uuid REFERENCES app_users(id), updated_at timestamptz NOT NULL DEFAULT now()
);
-- Also support local installations of the earlier, not-yet-released version.
ALTER TABLE promotion_settings ADD COLUMN IF NOT EXISTS signup_amount_cents bigint NOT NULL DEFAULT 100000;
ALTER TABLE promotion_settings ADD COLUMN IF NOT EXISTS referral_amount_cents bigint NOT NULL DEFAULT 25000;
-- Older deployed schemas may have PostgreSQL-generated inline CHECK names.
-- Remove those too, before 041 activates the current $250 referral amount.
ALTER TABLE promotion_settings DROP CONSTRAINT IF EXISTS promotion_settings_signup_amount_cents_check;
ALTER TABLE promotion_settings DROP CONSTRAINT IF EXISTS promotion_settings_referral_amount_cents_check;
ALTER TABLE promotion_settings DROP CONSTRAINT IF EXISTS promotion_settings_signup_amount_check;
ALTER TABLE promotion_settings ADD CONSTRAINT promotion_settings_signup_amount_check CHECK(signup_amount_cents BETWEEN 1 AND 100000000);
ALTER TABLE promotion_settings DROP CONSTRAINT IF EXISTS promotion_settings_referral_amount_check;
ALTER TABLE promotion_settings ADD CONSTRAINT promotion_settings_referral_amount_check CHECK(referral_amount_cents BETWEEN 1 AND 100000000);
INSERT INTO promotion_settings(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS promotion_codes (
 user_id uuid PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
 code uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS promotion_referrals (
 invitee_id uuid PRIMARY KEY REFERENCES app_users(id),
 referrer_id uuid NOT NULL REFERENCES app_users(id),
 first_deposit_id uuid REFERENCES funding_requests(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(invitee_id<>referrer_id)
);
CREATE TABLE IF NOT EXISTS promotion_rewards (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN ('signup','referrer','invitee')),
 subject_id uuid NOT NULL REFERENCES app_users(id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 amount_cents bigint NOT NULL CHECK(amount_cents>0),
 funding_id uuid REFERENCES funding_requests(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(kind,subject_id,user_id),
 CHECK((kind='signup' AND subject_id=user_id AND funding_id IS NULL) OR (kind='referrer' AND subject_id<>user_id AND funding_id IS NOT NULL) OR (kind='invitee' AND subject_id=user_id AND funding_id IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS promotion_decisions (
 reward_id uuid PRIMARY KEY REFERENCES promotion_rewards(id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 decision text NOT NULL CHECK(decision IN ('approved','rejected')),
 note text NOT NULL CHECK(length(note) BETWEEN 3 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS promotion_setting_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL REFERENCES app_users(id),
 signup_enabled boolean NOT NULL, referral_enabled boolean NOT NULL,
 signup_amount_cents bigint NOT NULL DEFAULT 100000, referral_amount_cents bigint NOT NULL DEFAULT 25000,
 revision integer NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE promotion_setting_events ADD COLUMN IF NOT EXISTS signup_amount_cents bigint NOT NULL DEFAULT 100000;
ALTER TABLE promotion_setting_events ADD COLUMN IF NOT EXISTS referral_amount_cents bigint NOT NULL DEFAULT 25000;
REVOKE ALL ON promotion_settings,promotion_codes,promotion_referrals,promotion_rewards,promotion_decisions,promotion_setting_events FROM PUBLIC;
DROP TRIGGER IF EXISTS promotion_rewards_immutable ON promotion_rewards;
CREATE TRIGGER promotion_rewards_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON promotion_rewards FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
DROP TRIGGER IF EXISTS promotion_decisions_immutable ON promotion_decisions;
CREATE TRIGGER promotion_decisions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON promotion_decisions FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
DROP TRIGGER IF EXISTS promotion_setting_events_immutable ON promotion_setting_events;
CREATE TRIGGER promotion_setting_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON promotion_setting_events FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();

-- Called in the self-service account-creation transaction. An unknown code
-- aborts signup rather than silently attributing a referral to the wrong user.
CREATE OR REPLACE FUNCTION promotion_register(p_user uuid,p_code uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE settings promotion_settings%ROWTYPE; referrer uuid;
BEGIN
 SELECT * INTO settings FROM promotion_settings WHERE singleton=true;
 IF NOT FOUND THEN RAISE EXCEPTION 'Promotion configuration unavailable'; END IF;
 IF settings.signup_enabled THEN
  INSERT INTO promotion_rewards(kind,subject_id,user_id,amount_cents) VALUES('signup',p_user,p_user,settings.signup_amount_cents) ON CONFLICT DO NOTHING;
 END IF;
 IF p_code IS NOT NULL THEN
  IF NOT settings.referral_enabled THEN RAISE EXCEPTION 'Referral program is not enabled' USING ERRCODE='22023'; END IF;
  SELECT c.user_id INTO referrer FROM promotion_codes c JOIN app_users u ON u.id=c.user_id WHERE c.code=p_code AND u.access_status='active';
  IF referrer IS NULL OR referrer=p_user THEN RAISE EXCEPTION 'Invalid referral code' USING ERRCODE='22023'; END IF;
  INSERT INTO promotion_referrals(invitee_id,referrer_id) VALUES(p_user,referrer);
 END IF;
END; $$;
REVOKE ALL ON FUNCTION promotion_register(uuid,uuid) FROM PUBLIC;

-- Only a first production deposit with a posted journal can qualify. The row
-- lock serializes simultaneous first deposits for the same invited user.
CREATE OR REPLACE FUNCTION promotion_first_deposit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ref promotion_referrals%ROWTYPE; settings promotion_settings%ROWTYPE;
BEGIN
 IF NEW.environment<>'production' OR OLD.credited_journal_id IS NOT NULL OR NEW.credited_journal_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO ref FROM promotion_referrals WHERE invitee_id=NEW.user_id FOR UPDATE;
 IF NOT FOUND OR ref.first_deposit_id IS NOT NULL THEN RETURN NEW; END IF;
 UPDATE promotion_referrals SET first_deposit_id=NEW.id WHERE invitee_id=NEW.user_id;
 SELECT * INTO settings FROM promotion_settings WHERE singleton=true;
 IF settings.referral_enabled THEN
  INSERT INTO promotion_rewards(kind,subject_id,user_id,amount_cents,funding_id) VALUES
   ('referrer',ref.invitee_id,ref.referrer_id,settings.referral_amount_cents,NEW.id),('invitee',ref.invitee_id,ref.invitee_id,settings.referral_amount_cents,NEW.id)
  ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS promotion_qualifying_deposit ON funding_requests;
CREATE TRIGGER promotion_qualifying_deposit AFTER UPDATE OF credited_journal_id ON funding_requests FOR EACH ROW EXECUTE FUNCTION promotion_first_deposit();

CREATE OR REPLACE FUNCTION promotion_decide(p_reward uuid,p_actor uuid,p_decision text,p_note text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE reward promotion_rewards%ROWTYPE; previous promotion_decisions%ROWTYPE; eligible boolean;
BEGIN
 IF p_decision NOT IN ('approved','rejected') OR length(trim(p_note)) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
 SELECT * INTO reward FROM promotion_rewards WHERE id=p_reward FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reward not found' USING ERRCODE='P0002'; END IF;
 SELECT * INTO previous FROM promotion_decisions WHERE reward_id=p_reward;
 IF FOUND THEN
  IF previous.decision=p_decision AND previous.actor_id=p_actor AND previous.note=p_note THEN RETURN; END IF;
  RAISE EXCEPTION 'Reward already reviewed' USING ERRCODE='40001';
 END IF;
 IF p_decision='approved' THEN
  SELECT EXISTS(SELECT 1 FROM app_users WHERE id=reward.user_id AND email_verified_at IS NOT NULL AND access_status='active') INTO eligible;
  IF NOT eligible THEN RAISE EXCEPTION 'Recipient must be active and email verified' USING ERRCODE='22023'; END IF;
  IF reward.funding_id IS NOT NULL THEN
   -- Serialize approval against changes to the deposit status.
   PERFORM 1 FROM funding_requests f WHERE f.id=reward.funding_id AND f.environment='production' AND f.credited_journal_id IS NOT NULL AND f.provider_status='finished' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Qualifying deposit is no longer eligible' USING ERRCODE='22023'; END IF;
  END IF;
 END IF;
 INSERT INTO promotion_decisions(reward_id,actor_id,decision,note) VALUES(p_reward,p_actor,p_decision,p_note);
END; $$;
REVOKE ALL ON FUNCTION promotion_decide(uuid,uuid,text,text) FROM PUBLIC;
DROP FUNCTION IF EXISTS promotion_configure(uuid,integer,boolean,boolean);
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
