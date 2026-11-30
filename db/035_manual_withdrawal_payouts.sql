-- Manual external payout attestation, not an integration or proof of receipt.
-- A preparation permanently freezes reviews/releases while the operator handles
-- the payment outside the application. Ambiguous cases require investigation.
ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_type_check CHECK(type IN ('welcome','sign_in','password_changed','support_received','workspace_saved','preview','trade_settled','withdrawal_requested','withdrawal_reviewing','withdrawal_approved','withdrawal_rejected','withdrawal_cancelled','deposit_credited','payment_failed','payment_expired','admin_balance_adjusted','admin_access_changed','admin_account_created','admin_setup_requested','admin_account_updated','secure_message','account_notice','admin_signup_alert','promotion_reward_pending','promotion_reward_approved','promotion_reward_rejected','withdrawal_sent','withdrawal_completed','withdrawal_failed','withdrawal_refunded'));
CREATE TABLE IF NOT EXISTS withdrawal_payout_preparations (
 withdrawal_id uuid PRIMARY KEY REFERENCES withdrawal_requests(id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS withdrawal_payout_accesses (
 id uuid PRIMARY KEY, withdrawal_id uuid NOT NULL REFERENCES withdrawal_payout_preparations(withdrawal_id),
 actor_id uuid NOT NULL REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS withdrawal_payout_accesses_immutable ON withdrawal_payout_accesses;
CREATE TRIGGER withdrawal_payout_accesses_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON withdrawal_payout_accesses FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
CREATE TABLE IF NOT EXISTS withdrawal_payout_records (
 withdrawal_id uuid PRIMARY KEY REFERENCES withdrawal_payout_preparations(withdrawal_id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 method text NOT NULL CHECK(method IN ('ach','wire','crypto')),
 asset text NOT NULL REFERENCES ledger_assets(code),
 transfer_reference text NOT NULL CHECK(length(transfer_reference) BETWEEN 4 AND 200),
 counterpart_id uuid NOT NULL REFERENCES ledger_accounts(id),
 journal_id uuid NOT NULL UNIQUE REFERENCES ledger_journals(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(method,asset,transfer_reference)
);
DROP TRIGGER IF EXISTS withdrawal_payout_preparations_immutable ON withdrawal_payout_preparations;
CREATE TRIGGER withdrawal_payout_preparations_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON withdrawal_payout_preparations FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
DROP TRIGGER IF EXISTS withdrawal_payout_records_immutable ON withdrawal_payout_records;
CREATE TRIGGER withdrawal_payout_records_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON withdrawal_payout_records FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
CREATE OR REPLACE FUNCTION withdrawal_payout_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rid uuid;
BEGIN
 IF TG_TABLE_NAME='admin_review_events' THEN rid:=NEW.reservation_id;
 ELSE IF NEW.state<>'released' THEN RETURN NEW; END IF; rid:=NEW.reservation_id; END IF;
 IF EXISTS(SELECT 1 FROM withdrawal_payout_preparations WHERE withdrawal_id=rid) THEN RAISE EXCEPTION 'Payout is being handled; review or release is blocked' USING ERRCODE='40001'; END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS withdrawal_payout_freeze_review ON admin_review_events;
CREATE TRIGGER withdrawal_payout_freeze_review BEFORE INSERT ON admin_review_events FOR EACH ROW EXECUTE FUNCTION withdrawal_payout_freeze();
DROP TRIGGER IF EXISTS withdrawal_payout_freeze_release ON fund_reservation_events;
CREATE TRIGGER withdrawal_payout_freeze_release BEFORE INSERT ON fund_reservation_events FOR EACH ROW EXECUTE FUNCTION withdrawal_payout_freeze();
CREATE OR REPLACE FUNCTION prepare_manual_withdrawal(p_id uuid,p_actor uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE current_actor uuid;
BEGIN
 PERFORM 1 FROM fund_reservations r JOIN withdrawal_requests w ON w.id=r.id WHERE r.id=p_id FOR UPDATE OF r;
 IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal not found' USING ERRCODE='P0002'; END IF;
 SELECT actor_id INTO current_actor FROM withdrawal_payout_preparations WHERE withdrawal_id=p_id;
 IF FOUND THEN
  IF current_actor IS DISTINCT FROM p_actor OR EXISTS(SELECT 1 FROM withdrawal_payout_records WHERE withdrawal_id=p_id) OR EXISTS(SELECT 1 FROM withdrawal_payout_failures WHERE withdrawal_id=p_id) THEN RAISE EXCEPTION 'Payout already assigned or recorded' USING ERRCODE='40001'; END IF;
  RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM fund_reservation_states WHERE id=p_id AND state='held') OR
  (SELECT decision FROM admin_review_events WHERE reservation_id=p_id ORDER BY revision DESC LIMIT 1) IS DISTINCT FROM 'approved' THEN
  RAISE EXCEPTION 'A held approved withdrawal is required' USING ERRCODE='40001';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM ledger_accounts a JOIN fund_reservations r ON r.asset=a.asset WHERE r.id=p_id AND a.user_id IS NULL AND a.kind IN ('custody','clearing')) THEN RAISE EXCEPTION 'Matching business account not configured' USING ERRCODE='22023'; END IF;
 INSERT INTO withdrawal_payout_preparations(withdrawal_id,actor_id) VALUES(p_id,p_actor);
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),p_actor,'withdrawal.payout_prepared');
END; $$;
CREATE OR REPLACE FUNCTION record_manual_withdrawal_sent(p_id uuid,p_actor uuid,p_reference text,p_counterpart uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r fund_reservations%ROWTYPE; d withdrawal_destinations%ROWTYPE; prior withdrawal_payout_records%ROWTYPE; journal uuid;
BEGIN
 SELECT f.* INTO r FROM fund_reservations f JOIN withdrawal_requests w ON w.id=f.id WHERE f.id=p_id FOR UPDATE OF f;
 IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal not found' USING ERRCODE='P0002'; END IF;
 SELECT * INTO d FROM withdrawal_destinations WHERE id=(SELECT destination_id FROM withdrawal_requests WHERE id=p_id);
 IF p_reference IS NULL OR length(trim(p_reference)) NOT BETWEEN 4 AND 200 OR p_reference<>trim(p_reference) OR p_reference ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Invalid external transfer reference' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM withdrawal_payout_preparations WHERE withdrawal_id=p_id AND actor_id=p_actor) THEN RAISE EXCEPTION 'Payout must be prepared by this operator' USING ERRCODE='40001'; END IF;
 SELECT * INTO prior FROM withdrawal_payout_records WHERE withdrawal_id=p_id;
 IF FOUND THEN
  IF prior.actor_id IS DISTINCT FROM p_actor OR prior.transfer_reference IS DISTINCT FROM p_reference OR prior.counterpart_id IS DISTINCT FROM p_counterpart THEN RAISE EXCEPTION 'Payout already recorded differently' USING ERRCODE='40001'; END IF;
  RETURN prior.journal_id;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM fund_reservation_states WHERE id=p_id AND state='held') OR
  (SELECT decision FROM admin_review_events WHERE reservation_id=p_id ORDER BY revision DESC LIMIT 1) IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'Approved funds must remain held' USING ERRCODE='40001'; END IF;
 IF NOT EXISTS(SELECT 1 FROM ledger_accounts WHERE id=p_counterpart AND kind IN ('custody','clearing') AND user_id IS NULL AND asset=r.asset) THEN RAISE EXCEPTION 'Matching business account required' USING ERRCODE='22023'; END IF;
 -- Recording is an operator attestation, not independent payment evidence.
 journal:=consume_customer_funds(r.user_id,p_id,gen_random_uuid(),'withdrawal-payout:'||p_id::text,'manual-withdrawal:'||p_id::text,p_counterpart);
 INSERT INTO withdrawal_payout_records(withdrawal_id,actor_id,method,asset,transfer_reference,counterpart_id,journal_id) VALUES(p_id,p_actor,d.kind,r.asset,p_reference,p_counterpart,journal);
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),p_actor,'withdrawal.payout_recorded');
 RETURN journal;
END; $$;
CREATE OR REPLACE FUNCTION enqueue_withdrawal_sent_email() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r fund_reservations%ROWTYPE; d withdrawal_destinations%ROWTYPE; precision_value int;
BEGIN
 SELECT * INTO r FROM fund_reservations WHERE id=NEW.withdrawal_id;
 SELECT * INTO d FROM withdrawal_destinations WHERE id=(SELECT destination_id FROM withdrawal_requests WHERE id=NEW.withdrawal_id);
 SELECT decimals INTO precision_value FROM ledger_assets WHERE code=r.asset;
 INSERT INTO email_outbox(id,user_id,event_key,type,payload) VALUES(gen_random_uuid(),r.user_id,'withdrawal-sent:'||r.id,'withdrawal_sent',jsonb_build_object('reference',r.id::text,'occurredAt',NEW.created_at,'units',r.units::text,'decimals',precision_value,'asset',r.asset,'destinationKind',d.kind,'destinationMasked',d.masked)) ON CONFLICT(event_key) DO NOTHING;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS withdrawal_sent_email ON withdrawal_payout_records;
CREATE TRIGGER withdrawal_sent_email AFTER INSERT ON withdrawal_payout_records FOR EACH ROW EXECUTE FUNCTION enqueue_withdrawal_sent_email();
REVOKE ALL ON withdrawal_payout_preparations,withdrawal_payout_records,withdrawal_payout_accesses FROM PUBLIC;
REVOKE ALL ON FUNCTION prepare_manual_withdrawal(uuid,uuid),record_manual_withdrawal_sent(uuid,uuid,text,uuid),withdrawal_payout_freeze(),enqueue_withdrawal_sent_email() FROM PUBLIC;
