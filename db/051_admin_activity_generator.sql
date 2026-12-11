-- Administrator tooling for clearly labelled generated account history.
-- Every generated item is an ordinary balanced double-entry journal. Nothing
-- here confirms an external payment, trade, custody or a direct balance edit.
CREATE TABLE IF NOT EXISTS admin_activity_generations (
 id uuid PRIMARY KEY,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 asset text NOT NULL REFERENCES ledger_assets(code),
 cadence text NOT NULL CHECK(cadence IN ('daily','weekly','monthly')),
 per_period smallint NOT NULL CHECK(per_period BETWEEN 1 AND 5),
 start_date date NOT NULL,
 end_date date NOT NULL,
 opening_units numeric NOT NULL CHECK(opening_units=trunc(opening_units) AND abs(opening_units)<1e38),
 closing_units numeric NOT NULL CHECK(closing_units=trunc(closing_units) AND abs(closing_units)<1e38),
 credit_count integer NOT NULL CHECK(credit_count>=0),
 debit_count integer NOT NULL CHECK(debit_count>=0),
 credit_units numeric NOT NULL CHECK(credit_units>=0),
 debit_units numeric NOT NULL CHECK(debit_units>=0),
 journal_count integer NOT NULL CHECK(journal_count BETWEEN 1 AND 750),
 reason text NOT NULL CHECK(length(reason) BETWEEN 10 AND 500),
 evidence_ref text NOT NULL CHECK(length(evidence_ref) BETWEEN 3 AND 200),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(end_date>=start_date),
 CHECK(closing_units=opening_units+credit_units-debit_units)
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_transaction_generation_evidence ON admin_activity_generations(evidence_ref);
DROP TRIGGER IF EXISTS admin_activity_generations_immutable ON admin_activity_generations;
CREATE TRIGGER admin_activity_generations_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_activity_generations FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
CREATE TABLE IF NOT EXISTS admin_activity_generator_entries (
 journal_id uuid PRIMARY KEY REFERENCES ledger_journals(id),
 generation_id uuid NOT NULL REFERENCES admin_activity_generations(id),
 sequence integer NOT NULL CHECK(sequence>0),
 direction text NOT NULL CHECK(direction IN ('credit','debit')),
 magnitude_units numeric NOT NULL CHECK(magnitude_units>0 AND magnitude_units=trunc(magnitude_units) AND magnitude_units<1e38),
 merchant text NOT NULL CHECK(length(merchant) BETWEEN 1 AND 80),
 category text NOT NULL CHECK(length(category) BETWEEN 1 AND 40),
 UNIQUE(generation_id,sequence)
);
DROP TRIGGER IF EXISTS admin_activity_generator_entries_immutable ON admin_activity_generator_entries;
CREATE TRIGGER admin_activity_generator_entries_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_activity_generator_entries FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
CREATE TABLE IF NOT EXISTS admin_activity_generator_accounts (
 asset text PRIMARY KEY REFERENCES ledger_assets(code),
 account_id uuid NOT NULL UNIQUE REFERENCES ledger_accounts(id)
);
DROP TRIGGER IF EXISTS admin_activity_generator_accounts_immutable ON admin_activity_generator_accounts;
CREATE TRIGGER admin_activity_generator_accounts_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_activity_generator_accounts FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();

-- ledger_post always stamps now(). Generated history needs its occurrence time,
-- so this wrapper marks the session, and a BEFORE INSERT trigger on
-- ledger_journals consumes the mark for this statement only.
LOCK TABLE ledger_journals IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE ledger_journals ADD COLUMN IF NOT EXISTS activity_occurred_at timestamptz;
CREATE OR REPLACE FUNCTION ledger_activity_stamp() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE at timestamptz;
BEGIN
 at:=nullif(current_setting('invemon.activity_at',true),'')::timestamptz;
 IF at IS NOT NULL THEN
  IF at<timestamptz '2000-01-01' OR at>now()+interval '1 day' THEN RAISE EXCEPTION 'Invalid occurrence time'; END IF;
  NEW.created_at:=at; NEW.activity_occurred_at:=at;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS ledger_activity_stamp ON ledger_journals;
CREATE TRIGGER ledger_activity_stamp BEFORE INSERT ON ledger_journals FOR EACH ROW EXECUTE FUNCTION ledger_activity_stamp();

CREATE OR REPLACE FUNCTION admin_activity_generator_clearing(p_asset text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE chosen uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('admin-generation-asset:'||p_asset,0));
 SELECT account_id INTO chosen FROM admin_activity_generator_accounts WHERE asset=p_asset;
 IF chosen IS NULL THEN
  INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES(gen_random_uuid(),p_asset,'clearing',NULL) RETURNING id INTO chosen;
  INSERT INTO admin_activity_generator_accounts(asset,account_id) VALUES(p_asset,chosen);
 END IF;
 RETURN chosen;
END; $$;
REVOKE ALL ON FUNCTION admin_activity_generator_clearing(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin_activity_generate(
 p_id uuid,p_actor uuid,p_user uuid,p_asset text,p_cadence text,p_per_period integer,
 p_start date,p_end date,p_seed text,p_reason text,p_evidence text
) RETURNS TABLE(out_journal_id uuid,out_occurred_at timestamptz,out_direction text,out_units text,out_merchant text,out_category text)
LANGUAGE plpgsql AS $$
DECLARE
 previous admin_activity_generations%ROWTYPE;
 customer_account uuid; clearing_account uuid;
 slot date; period_end date; occurrence timestamptz;
 seed bigint; seq integer:=0; sign integer; magnitude numeric; item jsonb;
 merchant text; category text; posted uuid; direction text;
 plan jsonb:='[]'::jsonb;
 opening numeric; running numeric; credits integer:=0; debits integer:=0;
 credit_total numeric:=0; debit_total numeric:=0;
BEGIN
 IF p_cadence IS NULL OR p_cadence NOT IN ('daily','weekly','monthly') THEN RAISE EXCEPTION 'Unsupported cadence' USING ERRCODE='22023'; END IF;
 IF p_per_period IS NULL OR p_per_period NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'Period transaction count must be 1-5' USING ERRCODE='22023'; END IF;
 IF p_start IS NULL OR p_end IS NULL OR p_end<p_start OR p_end>current_date OR p_start<current_date-interval '10 years' THEN RAISE EXCEPTION 'Date range must be ordered, ending on or before today' USING ERRCODE='22023'; END IF;
 IF p_id IS NULL OR p_actor IS NULL OR p_user IS NULL OR p_actor=p_user
  OR length(coalesce(trim(p_reason),'')) NOT BETWEEN 10 AND 500
  OR length(coalesce(trim(p_evidence),'')) NOT BETWEEN 3 AND 200
  OR length(coalesce(p_seed,'')) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'Invalid generation parameters' USING ERRCODE='22023'; END IF;
 IF (p_end-p_start)>3650 OR ((p_end-p_start)+1)*p_per_period>750 THEN RAISE EXCEPTION 'Generation exceeds the 750-entry safety limit' USING ERRCODE='22023'; END IF;
 IF p_asset IS DISTINCT FROM 'USD' THEN RAISE EXCEPTION 'Only USD generated history is supported' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM ledger_assets WHERE code=p_asset) THEN RAISE EXCEPTION 'Asset not found' USING ERRCODE='P0002'; END IF;

 PERFORM pg_advisory_xact_lock(hashtextextended('admin-generation:'||p_id::text,0));
 SELECT * INTO previous FROM admin_activity_generations WHERE id=p_id;
 IF FOUND THEN
  IF previous.actor_id<>p_actor OR previous.user_id<>p_user OR previous.asset<>p_asset OR previous.cadence<>p_cadence
   OR previous.per_period<>p_per_period OR previous.start_date<>p_start OR previous.end_date<>p_end
   OR previous.reason<>trim(p_reason) OR previous.evidence_ref<>trim(p_evidence) THEN RAISE EXCEPTION 'Generation key reused with different details' USING ERRCODE='40001'; END IF;
  RETURN QUERY SELECT j.id,j.created_at,se.direction,se.magnitude_units::text,se.merchant,se.category
   FROM admin_activity_generator_entries se JOIN ledger_journals j ON j.id=se.journal_id
   WHERE se.generation_id=p_id ORDER BY se.sequence;
  RETURN;
 END IF;

 IF NOT EXISTS(SELECT 1 FROM app_users WHERE id=p_user) THEN RAISE EXCEPTION 'Customer not found' USING ERRCODE='P0002'; END IF;
 IF EXISTS(SELECT 1 FROM staff_access WHERE user_id=p_user AND active) THEN RAISE EXCEPTION 'Generation cannot target staff accounts' USING ERRCODE='22023'; END IF;
 clearing_account:=admin_activity_generator_clearing(p_asset);
 INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES(gen_random_uuid(),p_asset,'customer_liability',p_user) ON CONFLICT DO NOTHING;
 SELECT id INTO STRICT customer_account FROM ledger_accounts WHERE user_id=p_user AND asset=p_asset;
 PERFORM lock_customer_funds(customer_account);
 SELECT coalesce(total_units::numeric,0) INTO opening FROM ledger_spendable_balances WHERE id=customer_account;

 -- Phase one: decide every entry deterministically before writing anything, so
 -- the immutable header row can state exact movement totals up front.
 running:=opening;
 slot:=p_start;
 WHILE slot<=p_end LOOP
  period_end:=CASE p_cadence WHEN 'daily' THEN slot WHEN 'weekly' THEN least(slot+6,p_end) ELSE least((date_trunc('month',slot)+interval '1 month'-interval '1 day')::date,p_end) END;
  FOR i IN 1..p_per_period LOOP
   seq:=seq+1;
   seed:=('x'||substr(md5(p_seed||':'||p_id::text||':'||seq::text),1,15))::bit(60)::bigint;
   occurrence:=make_timestamptz(extract(year from period_end)::int,extract(month from period_end)::int,extract(day from period_end)::int,
    9+(abs(seed>>13)%10)::int,(abs(seed>>23)%60)::int,(abs(seed>>33)%60)::int,'UTC');
   magnitude:=(100+abs(seed>>17)%49901)::numeric; -- atomic USD cents: $1.00-$500.00
   sign:=CASE WHEN abs(seed>>29)%100<60 THEN 1 ELSE -1 END;
   IF sign<0 AND running-magnitude<0 THEN sign:=1; END IF;
   IF sign>0 THEN
    merchant:=(ARRAY['Payroll Deposit','Interest Credit','Whole Foods Market','Local Market','Neighborhood Cafe','City Transit','Online Retail','Insurance Premium','Pharmacy'])[1+abs(seed>>11)%9];
   ELSE
    merchant:=(ARRAY['Whole Foods Market','Local Market','Corner Grocer','Neighborhood Cafe','Coffee Shop','City Transit','Fuel Stop','Online Retail','Electric Utility','Mobile Carrier','Insurance Premium','Streaming Service','Cloud Storage','Gym Membership'])[1+abs(seed>>11)%14];
   END IF;
   category:=CASE merchant
    WHEN 'Whole Foods Market' THEN 'Groceries' WHEN 'Local Market' THEN 'Groceries' WHEN 'Corner Grocer' THEN 'Groceries'
    WHEN 'Neighborhood Cafe' THEN 'Dining' WHEN 'Coffee Shop' THEN 'Dining'
    WHEN 'City Transit' THEN 'Transport' WHEN 'Fuel Stop' THEN 'Transport'
    WHEN 'Online Retail' THEN 'Shopping' WHEN 'Streaming Service' THEN 'Subscriptions' WHEN 'Cloud Storage' THEN 'Subscriptions'
    WHEN 'Electric Utility' THEN 'Utilities' WHEN 'Mobile Carrier' THEN 'Utilities'
    WHEN 'Payroll Deposit' THEN 'Income' WHEN 'Interest Credit' THEN 'Income'
    WHEN 'Insurance Premium' THEN 'Insurance' WHEN 'Pharmacy' THEN 'Health' ELSE 'Health' END;
   plan:=plan||jsonb_build_array(jsonb_build_object(
    'sequence',seq,'occurredAt',occurrence,'direction',CASE WHEN sign>0 THEN 'credit' ELSE 'debit' END,
    'magnitude',magnitude::text,'merchant',merchant,'category',category));
   IF sign>0 THEN credits:=credits+1; credit_total:=credit_total+magnitude; running:=running+magnitude;
   ELSE debits:=debits+1; debit_total:=debit_total+magnitude; running:=running-magnitude; END IF;
  END LOOP;
  slot:=period_end+1;
 END LOOP;
 IF seq=0 THEN RAISE EXCEPTION 'No entries were requested' USING ERRCODE='22023'; END IF;

 INSERT INTO admin_activity_generations VALUES(
  p_id,p_actor,p_user,p_asset,p_cadence,p_per_period::smallint,p_start,p_end,opening,running,
  credits,debits,credit_total,debit_total,seq,trim(p_reason),trim(p_evidence),now());

 -- Phase two: post the balanced journals at their planned occurrence times.
 FOR item IN SELECT * FROM jsonb_array_elements(plan) LOOP
  seq:=(item->>'sequence')::integer; occurrence:=(item->>'occurredAt')::timestamptz;
  direction:=item->>'direction'; magnitude:=(item->>'magnitude')::numeric;
  merchant:=item->>'merchant'; category:=item->>'category'; sign:=CASE WHEN direction='credit' THEN 1 ELSE -1 END;
  PERFORM set_config('invemon.activity_at',occurrence::text,true);
  posted:=ledger_post(gen_random_uuid(),'generated:'||p_id::text||':'||seq::text,'generated:'||p_id::text||':'||seq::text,
   CASE WHEN sign>0 THEN
    jsonb_build_array(jsonb_build_object('accountId',customer_account,'asset',p_asset,'units',(-magnitude)::text),jsonb_build_object('accountId',clearing_account,'asset',p_asset,'units',magnitude::text))
   ELSE
    jsonb_build_array(jsonb_build_object('accountId',customer_account,'asset',p_asset,'units',magnitude::text),jsonb_build_object('accountId',clearing_account,'asset',p_asset,'units',(-magnitude)::text))
   END,NULL);
  IF (SELECT activity_occurred_at FROM ledger_journals WHERE id=posted) IS DISTINCT FROM occurrence THEN RAISE EXCEPTION 'Generated journal timestamp was not applied'; END IF;
  INSERT INTO admin_activity_generator_entries(journal_id,generation_id,sequence,direction,magnitude_units,merchant,category)
  VALUES(posted,p_id,seq,direction,magnitude,merchant,category);
  out_journal_id:=posted; out_occurred_at:=occurrence; out_direction:=direction;
  out_units:=magnitude::text; out_merchant:=merchant; out_category:=category;
  RETURN NEXT;
 END LOOP;
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),p_actor,'admin.customer.activity_generated');
 RETURN;
END; $$;
REVOKE ALL ON admin_activity_generations,admin_activity_generator_entries,admin_activity_generator_accounts FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_activity_generate(uuid,uuid,uuid,text,text,integer,date,date,text,text,text) FROM PUBLIC;
CREATE OR REPLACE VIEW customer_activity_events AS
 WITH owned AS (
 SELECT acc.user_id,e.journal_id,e.asset,(-sum(e.units))::text AS units,a.decimals
 FROM ledger_entries e JOIN ledger_accounts acc ON acc.id=e.account_id JOIN ledger_assets a ON a.code=e.asset
 WHERE acc.kind='customer_liability' GROUP BY acc.user_id,e.journal_id,e.asset,a.decimals
 )
 SELECT 'journal:'||j.id::text AS id,o.user_id,j.created_at,'accounting'::text AS kind,
 CASE WHEN se.journal_id IS NOT NULL THEN se.merchant
  WHEN EXISTS(SELECT 1 FROM promotion_reward_credits c WHERE c.journal_id=j.id) THEN 'Promotional bonus credited'
  WHEN j.reverses IS NOT NULL AND EXISTS(SELECT 1 FROM promotion_reward_credits c WHERE c.journal_id=j.reverses) THEN 'Promotional bonus reversed'
  WHEN EXISTS(SELECT 1 FROM admin_balance_adjustments aa WHERE aa.journal_id=j.id) THEN 'Manual balance update' WHEN j.reverses IS NULL THEN 'Accounting entry posted' ELSE 'Reversal entry posted' END AS title,
 CASE WHEN se.journal_id IS NOT NULL THEN 'Posted accounting entry generated by an administrator. It is not a deposit, payment, trade or independently confirmed transaction.'
  WHEN EXISTS(SELECT 1 FROM promotion_reward_credits c WHERE c.journal_id=j.id) THEN 'A promotional bonus was credited to your USD balance. Signup bonuses remain locked until administrator approval; referral bonuses are withdrawable on credit.'
  WHEN j.reverses IS NOT NULL AND EXISTS(SELECT 1 FROM promotion_reward_credits c WHERE c.journal_id=j.reverses) THEN 'A promotional bonus credit was reversed after review.'
  WHEN EXISTS(SELECT 1 FROM admin_balance_adjustments aa WHERE aa.journal_id=j.id) THEN 'Your ledger balance was manually updated. This is not a provider-confirmed deposit or payment.' ELSE 'Posted accounting change; not independent proof of settlement.' END::text AS description,
 j.id::text AS reference,'activity'::text AS destination,
 jsonb_agg(jsonb_build_object('asset',o.asset,'units',o.units,'decimals',o.decimals) ORDER BY o.asset) AS amounts
 FROM ledger_journals j JOIN owned o ON o.journal_id=j.id
 LEFT JOIN admin_activity_generator_entries se ON se.journal_id=j.id
 GROUP BY j.id,o.user_id,j.created_at,j.reverses,se.journal_id,se.merchant,se.category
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
