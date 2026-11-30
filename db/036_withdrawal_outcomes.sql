-- Manual attestations only: no bank/chain verification is performed here.
-- A returned payout is credited only after the operator attests that the full
-- amount has actually returned to the matching business source account.
ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_type_check CHECK(type IN ('welcome','sign_in','password_changed','support_received','workspace_saved','preview','trade_settled','withdrawal_requested','withdrawal_reviewing','withdrawal_approved','withdrawal_rejected','withdrawal_cancelled','deposit_credited','payment_failed','payment_expired','admin_balance_adjusted','admin_access_changed','admin_account_created','admin_setup_requested','admin_account_updated','secure_message','account_notice','admin_signup_alert','promotion_reward_pending','promotion_reward_approved','promotion_reward_rejected','withdrawal_sent','withdrawal_completed','withdrawal_failed','withdrawal_refunded'));
CREATE TABLE IF NOT EXISTS withdrawal_payout_completions (
 withdrawal_id uuid PRIMARY KEY REFERENCES withdrawal_payout_records(withdrawal_id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 evidence_reference text NOT NULL CHECK(length(evidence_reference) BETWEEN 4 AND 200),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS withdrawal_payout_failures (
 withdrawal_id uuid PRIMARY KEY REFERENCES withdrawal_payout_preparations(withdrawal_id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 reason text NOT NULL CHECK(length(reason) BETWEEN 4 AND 300),
 unsent boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 insertion_xid bigint NOT NULL DEFAULT txid_current()
);
CREATE TABLE IF NOT EXISTS withdrawal_payout_refunds (
 withdrawal_id uuid PRIMARY KEY REFERENCES withdrawal_payout_failures(withdrawal_id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 asset text NOT NULL REFERENCES ledger_assets(code),
 return_reference text NOT NULL CHECK(length(return_reference) BETWEEN 4 AND 200),
 reversal_journal_id uuid UNIQUE REFERENCES ledger_journals(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(asset,return_reference)
);
DROP TRIGGER IF EXISTS withdrawal_payout_completions_immutable ON withdrawal_payout_completions;
CREATE TRIGGER withdrawal_payout_completions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON withdrawal_payout_completions FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
DROP TRIGGER IF EXISTS withdrawal_payout_failures_immutable ON withdrawal_payout_failures;
CREATE TRIGGER withdrawal_payout_failures_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON withdrawal_payout_failures FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
DROP TRIGGER IF EXISTS withdrawal_payout_refunds_immutable ON withdrawal_payout_refunds;
CREATE TRIGGER withdrawal_payout_refunds_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON withdrawal_payout_refunds FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
-- Release only for an explicitly recorded unsent failure in this transaction.
CREATE OR REPLACE FUNCTION withdrawal_payout_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rid uuid;
BEGIN
 IF TG_TABLE_NAME='admin_review_events' THEN rid:=NEW.reservation_id;
 ELSE
  IF NEW.state<>'released' THEN RETURN NEW; END IF;
  rid:=NEW.reservation_id;
  IF EXISTS(SELECT 1 FROM withdrawal_payout_failures f WHERE f.withdrawal_id=rid AND f.unsent AND f.insertion_xid=txid_current()) THEN RETURN NEW; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM withdrawal_payout_preparations WHERE withdrawal_id=rid) THEN RAISE EXCEPTION 'Payout is being handled; review or release is blocked' USING ERRCODE='40001'; END IF;
 RETURN NEW;
END; $$;
CREATE OR REPLACE FUNCTION withdrawal_payout_send_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM withdrawal_payout_failures WHERE withdrawal_id=NEW.withdrawal_id) THEN RAISE EXCEPTION 'Failed payout cannot be recorded as sent' USING ERRCODE='40001'; END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS withdrawal_payout_send_after_failure ON withdrawal_payout_records;
CREATE TRIGGER withdrawal_payout_send_after_failure BEFORE INSERT ON withdrawal_payout_records FOR EACH ROW EXECUTE FUNCTION withdrawal_payout_send_guard();
CREATE OR REPLACE FUNCTION record_withdrawal_completion(p_id uuid,p_actor uuid,p_evidence text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE prior withdrawal_payout_completions%ROWTYPE;
BEGIN
 PERFORM 1 FROM fund_reservations r JOIN withdrawal_requests w ON w.id=r.id WHERE r.id=p_id FOR UPDATE OF r;
 IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal not found' USING ERRCODE='P0002'; END IF;
 IF p_evidence IS NULL OR length(trim(p_evidence)) NOT BETWEEN 4 AND 200 OR p_evidence<>trim(p_evidence) OR p_evidence ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Invalid evidence reference' USING ERRCODE='22023'; END IF;
 SELECT * INTO prior FROM withdrawal_payout_completions WHERE withdrawal_id=p_id;
 IF FOUND THEN
  IF prior.actor_id IS DISTINCT FROM p_actor OR prior.evidence_reference IS DISTINCT FROM p_evidence THEN RAISE EXCEPTION 'Completion recorded differently' USING ERRCODE='40001'; END IF;
  RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM withdrawal_payout_records WHERE withdrawal_id=p_id) OR EXISTS(SELECT 1 FROM withdrawal_payout_failures WHERE withdrawal_id=p_id) THEN RAISE EXCEPTION 'Recorded sent payout without failure required' USING ERRCODE='40001'; END IF;
 INSERT INTO withdrawal_payout_completions(withdrawal_id,actor_id,evidence_reference) VALUES(p_id,p_actor,p_evidence);
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),p_actor,'withdrawal.completion_recorded');
END; $$;
CREATE OR REPLACE FUNCTION record_withdrawal_failure(p_id uuid,p_actor uuid,p_reason text,p_unsent boolean,p_evidence text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r fund_reservations%ROWTYPE; prior withdrawal_payout_failures%ROWTYPE; sent boolean;
BEGIN
 SELECT f.* INTO r FROM fund_reservations f JOIN withdrawal_requests w ON w.id=f.id WHERE f.id=p_id FOR UPDATE OF f;
 IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal not found' USING ERRCODE='P0002'; END IF;
 IF p_unsent IS NULL OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 4 AND 300 OR p_reason<>trim(p_reason) OR p_reason ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Provide a customer-safe reason' USING ERRCODE='22023'; END IF;
 SELECT * INTO prior FROM withdrawal_payout_failures WHERE withdrawal_id=p_id;
 IF FOUND THEN
  IF prior.actor_id IS DISTINCT FROM p_actor OR prior.reason IS DISTINCT FROM p_reason OR prior.unsent IS DISTINCT FROM p_unsent THEN RAISE EXCEPTION 'Failure recorded differently' USING ERRCODE='40001'; END IF;
  IF p_unsent AND NOT EXISTS(SELECT 1 FROM withdrawal_payout_refunds WHERE withdrawal_id=p_id AND return_reference=p_evidence) THEN RAISE EXCEPTION 'Failure evidence differs' USING ERRCODE='40001'; END IF;
  RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM withdrawal_payout_preparations WHERE withdrawal_id=p_id) THEN RAISE EXCEPTION 'Prepared payout required' USING ERRCODE='40001'; END IF;
 SELECT EXISTS(SELECT 1 FROM withdrawal_payout_records WHERE withdrawal_id=p_id) INTO sent;
 IF p_unsent THEN
  IF NOT EXISTS(SELECT 1 FROM withdrawal_payout_preparations WHERE withdrawal_id=p_id AND actor_id=p_actor) THEN RAISE EXCEPTION 'Unsent status must be recorded by the assigned operator' USING ERRCODE='40001'; END IF;
  IF sent OR NOT EXISTS(SELECT 1 FROM fund_reservation_states WHERE id=p_id AND state='held') THEN RAISE EXCEPTION 'Only an unsent held payout can be released' USING ERRCODE='40001'; END IF;
  IF p_evidence IS NULL OR length(trim(p_evidence)) NOT BETWEEN 4 AND 200 OR p_evidence<>trim(p_evidence) OR p_evidence ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Unsent evidence reference required' USING ERRCODE='22023'; END IF;
 ELSE
  IF NOT sent THEN RAISE EXCEPTION 'Sent payout required; uncertain payments must be investigated' USING ERRCODE='40001'; END IF;
 END IF;
 INSERT INTO withdrawal_payout_failures(withdrawal_id,actor_id,reason,unsent) VALUES(p_id,p_actor,p_reason,p_unsent);
 IF p_unsent THEN
  PERFORM release_customer_funds(r.user_id,p_id,'Unsent withdrawal failed; funds released');
  INSERT INTO withdrawal_payout_refunds(withdrawal_id,actor_id,asset,return_reference,reversal_journal_id) VALUES(p_id,p_actor,r.asset,p_evidence,NULL);
 END IF;
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),p_actor,'withdrawal.failure_recorded');
END; $$;
CREATE OR REPLACE FUNCTION record_withdrawal_refund(p_id uuid,p_actor uuid,p_reference text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r fund_reservations%ROWTYPE; payout withdrawal_payout_records%ROWTYPE; prior withdrawal_payout_refunds%ROWTYPE; lines jsonb; journal uuid;
BEGIN
 SELECT f.* INTO r FROM fund_reservations f JOIN withdrawal_requests w ON w.id=f.id WHERE f.id=p_id FOR UPDATE OF f;
 IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal not found' USING ERRCODE='P0002'; END IF;
 IF p_reference IS NULL OR length(trim(p_reference)) NOT BETWEEN 4 AND 200 OR p_reference<>trim(p_reference) OR p_reference ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Return evidence reference required' USING ERRCODE='22023'; END IF;
 SELECT * INTO prior FROM withdrawal_payout_refunds WHERE withdrawal_id=p_id;
 IF FOUND THEN
  IF prior.actor_id IS DISTINCT FROM p_actor OR prior.return_reference IS DISTINCT FROM p_reference OR prior.reversal_journal_id IS NULL THEN RAISE EXCEPTION 'Refund recorded differently' USING ERRCODE='40001'; END IF;
  RETURN prior.reversal_journal_id;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM withdrawal_payout_failures WHERE withdrawal_id=p_id AND NOT unsent) THEN RAISE EXCEPTION 'A sent failed payout is required' USING ERRCODE='40001'; END IF;
 SELECT * INTO payout FROM withdrawal_payout_records WHERE withdrawal_id=p_id;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM fund_reservation_states WHERE id=p_id AND state='consumed' AND journal_id=payout.journal_id) THEN RAISE EXCEPTION 'Recorded debit required' USING ERRCODE='40001'; END IF;
 SELECT jsonb_agg(jsonb_build_object('accountId',account_id,'asset',asset,'units',(-units)::text) ORDER BY line) INTO lines FROM ledger_entries WHERE journal_id=payout.journal_id;
 journal:=ledger_post(gen_random_uuid(),'withdrawal-return:'||p_id::text,'manual-withdrawal-return:'||p_id::text,lines,payout.journal_id);
 INSERT INTO withdrawal_payout_refunds(withdrawal_id,actor_id,asset,return_reference,reversal_journal_id) VALUES(p_id,p_actor,r.asset,p_reference,journal);
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),p_actor,'withdrawal.refund_recorded');
 RETURN journal;
END; $$;
CREATE OR REPLACE FUNCTION enqueue_withdrawal_outcome_email() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r fund_reservations%ROWTYPE; d withdrawal_destinations%ROWTYPE; decimals_value int; event_type text; reason_value text;
BEGIN
 IF TG_TABLE_NAME='withdrawal_payout_failures' THEN IF NEW.unsent THEN RETURN NEW; END IF; END IF;
 event_type:=CASE TG_TABLE_NAME WHEN 'withdrawal_payout_completions' THEN 'withdrawal_completed' WHEN 'withdrawal_payout_failures' THEN 'withdrawal_failed' ELSE 'withdrawal_refunded' END;
 SELECT * INTO r FROM fund_reservations WHERE id=NEW.withdrawal_id;
 SELECT * INTO d FROM withdrawal_destinations WHERE id=(SELECT destination_id FROM withdrawal_requests WHERE id=NEW.withdrawal_id);
 SELECT decimals INTO decimals_value FROM ledger_assets WHERE code=r.asset;
 SELECT reason INTO reason_value FROM withdrawal_payout_failures WHERE withdrawal_id=NEW.withdrawal_id;
 INSERT INTO email_outbox(id,user_id,event_key,type,payload) VALUES(gen_random_uuid(),r.user_id,event_type||':'||r.id,event_type,jsonb_build_object('reference',r.id::text,'occurredAt',NEW.created_at,'units',r.units::text,'decimals',decimals_value,'asset',r.asset,'destinationKind',d.kind,'destinationMasked',d.masked,'failureReason',reason_value)) ON CONFLICT(event_key) DO NOTHING;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS withdrawal_completion_email ON withdrawal_payout_completions;
CREATE TRIGGER withdrawal_completion_email AFTER INSERT ON withdrawal_payout_completions FOR EACH ROW EXECUTE FUNCTION enqueue_withdrawal_outcome_email();
DROP TRIGGER IF EXISTS withdrawal_failure_email ON withdrawal_payout_failures;
CREATE TRIGGER withdrawal_failure_email AFTER INSERT ON withdrawal_payout_failures FOR EACH ROW EXECUTE FUNCTION enqueue_withdrawal_outcome_email();
DROP TRIGGER IF EXISTS withdrawal_refund_email ON withdrawal_payout_refunds;
CREATE TRIGGER withdrawal_refund_email AFTER INSERT ON withdrawal_payout_refunds FOR EACH ROW EXECUTE FUNCTION enqueue_withdrawal_outcome_email();
REVOKE ALL ON withdrawal_payout_completions,withdrawal_payout_failures,withdrawal_payout_refunds FROM PUBLIC;
REVOKE ALL ON FUNCTION record_withdrawal_completion(uuid,uuid,text),record_withdrawal_failure(uuid,uuid,text,boolean,text),record_withdrawal_refund(uuid,uuid,text),withdrawal_payout_send_guard(),enqueue_withdrawal_outcome_email() FROM PUBLIC;
