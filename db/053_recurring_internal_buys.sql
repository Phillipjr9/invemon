-- Customer-authorized recurring internal crypto purchases. These plans use
-- only configured USD:BANK -> crypto dealer pairs and existing dealer inventory.
-- No recurring plan is seeded or enabled by default.
CREATE TABLE IF NOT EXISTS recurring_buy_plans (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES app_users(id),
 pair_id uuid NOT NULL REFERENCES dealer_pairs(id),
 target_asset text NOT NULL REFERENCES ledger_assets(code),
 amount_units numeric NOT NULL CHECK(amount_units>0 AND amount_units=trunc(amount_units) AND amount_units<1e38),
 cadence text NOT NULL CHECK(cadence IN ('weekly','monthly')),
 policy_version text NOT NULL,
 policy_digest text NOT NULL CHECK(length(policy_digest)=64),
 next_run_at timestamptz NOT NULL,
 monthly_cap_units numeric NOT NULL DEFAULT 50000 CHECK(monthly_cap_units=50000),
 monthly_spent_units numeric NOT NULL DEFAULT 0 CHECK(monthly_spent_units>=0 AND monthly_spent_units<1e38),
 spend_month date NOT NULL DEFAULT date_trunc('month',now() AT TIME ZONE 'UTC')::date,
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused','cancelled')),
 failure_count integer NOT NULL DEFAULT 0 CHECK(failure_count>=0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 cancelled_at timestamptz,
 CHECK((state='cancelled')=(cancelled_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS recurring_buy_due ON recurring_buy_plans(next_run_at,id) WHERE state='active';
CREATE INDEX IF NOT EXISTS recurring_buy_owner ON recurring_buy_plans(user_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS recurring_buy_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 plan_id uuid NOT NULL REFERENCES recurring_buy_plans(id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 event_type text NOT NULL CHECK(event_type IN ('created','executed','failed','skipped','cancelled','paused')),
 quote_id uuid REFERENCES dealer_quotes(id),
 journal_id uuid REFERENCES ledger_journals(id),
 debit_units numeric CHECK(debit_units IS NULL OR debit_units>=0),
 detail text NOT NULL CHECK(length(detail)<=500),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS recurring_buy_events_owner ON recurring_buy_events(user_id,created_at DESC,id DESC);
DROP TRIGGER IF EXISTS recurring_buy_events_immutable ON recurring_buy_events;
CREATE TRIGGER recurring_buy_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON recurring_buy_events FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();

-- The first purchase is the reviewed quote the customer confirms while
-- creating the mandate. Both settlement and mandate insertion are atomic.
CREATE OR REPLACE FUNCTION activate_recurring_buy(p_plan uuid,p_user uuid,p_quote uuid,p_cadence text,p_policy_version text,p_policy_digest text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE q dealer_quotes; result uuid; existing recurring_buy_plans; debit numeric;
BEGIN
 IF p_cadence NOT IN ('weekly','monthly') OR p_policy_version IS NULL OR p_policy_digest IS NULL OR length(p_policy_digest)<>64 THEN RAISE EXCEPTION 'Invalid recurring authorization' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('recurring-buy:'||p_user::text,0));
 SELECT * INTO existing FROM recurring_buy_plans WHERE id=p_plan AND user_id=p_user FOR UPDATE;
 IF FOUND THEN
  SELECT * INTO q FROM dealer_quotes WHERE id=p_quote AND user_id=p_user;
  SELECT journal_id INTO result FROM recurring_buy_events WHERE plan_id=p_plan AND event_type='created' AND quote_id=p_quote;
  IF result IS NOT NULL AND q.id IS NOT NULL AND existing.pair_id=q.pair_id AND existing.target_asset=q.target_asset AND existing.amount_units=q.source_units AND existing.cadence=p_cadence AND existing.policy_version=p_policy_version AND existing.policy_digest=p_policy_digest THEN RETURN result; END IF;
  RAISE EXCEPTION 'Plan identifier already used with different confirmation details' USING ERRCODE='22023';
 END IF;
 SELECT * INTO q FROM dealer_quotes WHERE id=p_quote AND user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Quote not found' USING ERRCODE='P0002'; END IF;
 IF q.source_asset<>'USD:BANK' OR NOT EXISTS(SELECT 1 FROM dealer_assets WHERE code=q.target_asset AND kind='crypto') OR NOT EXISTS(SELECT 1 FROM ledger_assets WHERE code='USD:BANK' AND decimals=2) THEN RAISE EXCEPTION 'Recurring buys require a two-decimal USD:BANK to crypto pair' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM recurring_buy_plans WHERE user_id=p_user AND state='active') THEN RAISE EXCEPTION 'Only one active recurring plan is allowed per account' USING ERRCODE='22023'; END IF;
 debit:=q.source_units+q.fee_units;
 IF debit>50000 THEN RAISE EXCEPTION 'First purchase exceeds the $500 monthly plan cap' USING ERRCODE='22023'; END IF;
 result:=accept_dealer_quote(p_quote,p_user);
 INSERT INTO recurring_buy_plans(id,user_id,pair_id,target_asset,amount_units,cadence,policy_version,policy_digest,next_run_at,spend_month,monthly_spent_units)
 VALUES(p_plan,p_user,q.pair_id,q.target_asset,q.source_units,p_cadence,p_policy_version,p_policy_digest,CASE WHEN p_cadence='weekly' THEN clock_timestamp()+interval '7 days' ELSE clock_timestamp()+interval '1 month' END,date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date,debit);
 INSERT INTO recurring_buy_events(plan_id,user_id,event_type,quote_id,journal_id,debit_units,detail)
 VALUES(p_plan,p_user,'created',p_quote,result,debit,'First reviewed purchase settled; recurring authorization created with a $500 UTC calendar-month debit cap.');
 RETURN result;
END; $$;

CREATE OR REPLACE FUNCTION cancel_recurring_buy(p_plan uuid,p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE current_state text;
BEGIN
 SELECT state INTO current_state FROM recurring_buy_plans WHERE id=p_plan AND user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Recurring plan not found' USING ERRCODE='P0002'; END IF;
 IF current_state='cancelled' THEN RETURN; END IF;
 UPDATE recurring_buy_plans SET state='cancelled',cancelled_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=p_plan;
 INSERT INTO recurring_buy_events(plan_id,user_id,event_type,detail) VALUES(p_plan,p_user,'cancelled','Customer cancelled future scheduled purchases.');
END; $$;

-- Called only by the authenticated scheduled worker. Row locks and SKIP LOCKED
-- make concurrent worker invocations safe. Each plan gets at most one attempt
-- per invocation; missed intervals are skipped, never caught up in a burst.
CREATE OR REPLACE FUNCTION run_due_recurring_buys(p_enabled boolean,p_limit integer,p_policy_version text,p_policy_digest text) RETURNS TABLE(plan_id uuid,outcome text) LANGUAGE plpgsql AS $$
DECLARE p recurring_buy_plans; qid uuid; journal uuid; debit numeric; failure text; current_month date; next_due timestamptz;
BEGIN
 IF p_limit NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Invalid batch limit' USING ERRCODE='22023'; END IF;
 FOR p IN SELECT * FROM recurring_buy_plans WHERE state='active' AND next_run_at<=clock_timestamp() ORDER BY next_run_at,id FOR UPDATE SKIP LOCKED LIMIT p_limit LOOP
  IF NOT EXISTS(SELECT 1 FROM account_legal_acceptances WHERE user_id=p.user_id AND policy_version=p_policy_version AND policy_digest=p_policy_digest)
    AND NOT EXISTS(SELECT 1 FROM account_policy_acceptances WHERE user_id=p.user_id AND policy_version=p_policy_version AND policy_digest=p_policy_digest) THEN
   UPDATE recurring_buy_plans SET state='paused',updated_at=clock_timestamp() WHERE id=p.id;
   INSERT INTO recurring_buy_events(plan_id,user_id,event_type,detail) VALUES(p.id,p.user_id,'paused','Current account policies changed. Review and reauthorize before creating a new plan.');
   plan_id:=p.id;outcome:='paused_policy';RETURN NEXT;CONTINUE;
  END IF;
  IF NOT p_enabled OR (SELECT paused FROM incident_controls WHERE feature='internal_trading') IS DISTINCT FROM false THEN
   plan_id:=p.id;outcome:='paused';RETURN NEXT;CONTINUE;
  END IF;
  current_month:=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date;
  BEGIN
   IF p.spend_month<>current_month THEN p.monthly_spent_units:=0; p.spend_month:=current_month; END IF;
   qid:=gen_random_uuid();
   PERFORM create_dealer_quote(qid,p.user_id,p.pair_id,p.amount_units::text);
   SELECT q.source_units+q.fee_units INTO debit FROM dealer_quotes q WHERE q.id=qid AND q.source_asset='USD:BANK' AND q.target_asset=p.target_asset AND EXISTS(SELECT 1 FROM dealer_assets a WHERE a.code=q.target_asset AND a.kind='crypto');
   IF NOT FOUND THEN RAISE EXCEPTION 'Configured pair changed; plan requires a new authorization' USING ERRCODE='22023'; END IF;
   IF p.monthly_spent_units+debit>p.monthly_cap_units THEN RAISE EXCEPTION 'Monthly recurring purchase cap reached' USING ERRCODE='22023'; END IF;
   journal:=accept_dealer_quote(qid,p.user_id);
   INSERT INTO recurring_buy_events(plan_id,user_id,event_type,quote_id,journal_id,debit_units,detail)
    VALUES(p.id,p.user_id,'executed',qid,journal,debit,'Scheduled internal purchase settled against configured inventory.');
   p.monthly_spent_units:=p.monthly_spent_units+debit;p.failure_count:=0;outcome:='executed';
  EXCEPTION WHEN OTHERS THEN
   GET STACKED DIAGNOSTICS failure=MESSAGE_TEXT;
   IF failure='Monthly recurring purchase cap reached' THEN
    outcome:='skipped';p.failure_count:=0;
    INSERT INTO recurring_buy_events(plan_id,user_id,event_type,detail) VALUES(p.id,p.user_id,'skipped','Monthly debit cap reached. This run was skipped; the plan will resume next calendar month.');
   ELSE
    p.failure_count:=p.failure_count+1;outcome:='failed';
    INSERT INTO recurring_buy_events(plan_id,user_id,event_type,detail)
     VALUES(p.id,p.user_id,CASE WHEN p.failure_count>=3 THEN 'paused' ELSE 'failed' END,left(failure,500));
   END IF;
  END;
  next_due:=p.next_run_at;
  WHILE next_due<=clock_timestamp() LOOP
   next_due:=next_due+CASE WHEN p.cadence='weekly' THEN interval '7 days' ELSE interval '1 month' END;
  END LOOP;
  UPDATE recurring_buy_plans SET monthly_spent_units=p.monthly_spent_units,spend_month=p.spend_month,
   failure_count=p.failure_count,state=CASE WHEN p.failure_count>=3 THEN 'paused' ELSE 'active' END,
   next_run_at=next_due,updated_at=clock_timestamp() WHERE id=p.id;
  plan_id:=p.id;RETURN NEXT;
 END LOOP;
END; $$;

REVOKE ALL ON recurring_buy_plans,recurring_buy_events FROM PUBLIC;
REVOKE ALL ON FUNCTION activate_recurring_buy(uuid,uuid,uuid,text,text,text),cancel_recurring_buy(uuid,uuid),run_due_recurring_buys(boolean,integer,text,text) FROM PUBLIC;
