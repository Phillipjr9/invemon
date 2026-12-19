-- Opt-in customer liquidity. Only an explicitly placed, reserved offer may be
-- matched; existing customer balances are never consumed as passive liquidity.
CREATE TABLE IF NOT EXISTS internal_market_offers (
 id uuid PRIMARY KEY REFERENCES fund_reservations(id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 give_asset text NOT NULL REFERENCES ledger_assets(code),
 give_units numeric NOT NULL CHECK(give_units>0 AND give_units=trunc(give_units) AND give_units<1e78),
 want_asset text NOT NULL REFERENCES ledger_assets(code),
 min_want_units numeric NOT NULL CHECK(min_want_units>0 AND min_want_units=trunc(min_want_units) AND min_want_units<1e78),
 state text NOT NULL CHECK(state IN ('open','filled','cancelled')) DEFAULT 'open',
 request_key uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(give_asset<>want_asset),
 UNIQUE(user_id,request_key)
);
CREATE INDEX IF NOT EXISTS internal_market_offers_book ON internal_market_offers(give_asset,want_asset,min_want_units,created_at,id) WHERE state='open';
CREATE TABLE IF NOT EXISTS internal_market_offer_events (
 offer_id uuid NOT NULL REFERENCES internal_market_offers(id),
 sequence smallint NOT NULL CHECK(sequence IN (1,2)),
 state text NOT NULL CHECK(state IN ('open','filled','cancelled')),
 execution_order_id uuid REFERENCES execution_orders(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(offer_id,sequence),
 CHECK((sequence=1 AND state='open' AND execution_order_id IS NULL) OR (sequence=2 AND state IN ('filled','cancelled'))),
 CHECK((state='filled' AND execution_order_id IS NOT NULL) OR (state<>'filled' AND execution_order_id IS NULL))
);
CREATE TABLE IF NOT EXISTS internal_market_counterparties (
 order_id uuid PRIMARY KEY REFERENCES execution_orders(id),
 source text NOT NULL CHECK(source IN ('customer_offer','treasury')),
 counterparty_user_id uuid REFERENCES app_users(id),
 counterparty_account_id uuid REFERENCES ledger_accounts(id),
 offer_id uuid REFERENCES internal_market_offers(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((source='customer_offer' AND counterparty_user_id IS NOT NULL AND counterparty_account_id IS NOT NULL AND offer_id IS NOT NULL)
    OR (source='treasury' AND counterparty_user_id IS NULL AND counterparty_account_id IS NOT NULL AND offer_id IS NULL))
);
DROP TRIGGER IF EXISTS internal_market_offer_events_immutable ON internal_market_offer_events;
CREATE TRIGGER internal_market_offer_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON internal_market_offer_events FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
DROP TRIGGER IF EXISTS internal_market_counterparties_immutable ON internal_market_counterparties;
CREATE TRIGGER internal_market_counterparties_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON internal_market_counterparties FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();

CREATE OR REPLACE FUNCTION create_internal_market_offer(p_id uuid,p_user uuid,p_give_asset text,p_give_units text,p_want_asset text,p_min_want_units text,p_key uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE account_id uuid; existing internal_market_offers;
BEGIN
 IF p_give_asset IS NULL OR p_want_asset IS NULL OR p_give_asset=p_want_asset OR p_give_units IS NULL OR p_give_units !~ '^[1-9][0-9]{0,77}$' OR p_min_want_units IS NULL OR p_min_want_units !~ '^[1-9][0-9]{0,77}$' THEN RAISE EXCEPTION 'Invalid internal offer' USING ERRCODE='22023'; END IF;
 SELECT * INTO existing FROM internal_market_offers WHERE user_id=p_user AND request_key=p_key;
 IF FOUND THEN
  IF existing.give_asset IS DISTINCT FROM p_give_asset OR existing.give_units IS DISTINCT FROM p_give_units::numeric OR existing.want_asset IS DISTINCT FROM p_want_asset OR existing.min_want_units IS DISTINCT FROM p_min_want_units::numeric THEN RAISE EXCEPTION 'Offer idempotency key reused with different terms' USING ERRCODE='22023'; END IF;
  RETURN existing.id;
 END IF;
 SELECT id INTO account_id FROM ledger_accounts WHERE user_id=p_user AND asset=p_give_asset AND kind='customer_liability';
 IF account_id IS NULL THEN RAISE EXCEPTION 'Offer source balance unavailable' USING ERRCODE='22023'; END IF;
 PERFORM reserve_customer_funds(p_id,p_user,account_id,p_give_asset,p_give_units,'order','internal-offer:'||p_key::text);
 INSERT INTO internal_market_offers(id,user_id,give_asset,give_units,want_asset,min_want_units,request_key) VALUES(p_id,p_user,p_give_asset,p_give_units::numeric,p_want_asset,p_min_want_units::numeric,p_key);
 INSERT INTO internal_market_offer_events(offer_id,sequence,state) VALUES(p_id,1,'open');
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),p_user,'market.offer.opened');
 RETURN p_id;
END; $$;

CREATE OR REPLACE FUNCTION cancel_internal_market_offer(p_offer uuid,p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE offer internal_market_offers;
BEGIN
 SELECT * INTO offer FROM internal_market_offers WHERE id=p_offer AND user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Offer not found' USING ERRCODE='P0002'; END IF;
 IF offer.state='cancelled' THEN RETURN; END IF;
 IF offer.state<>'open' THEN RAISE EXCEPTION 'Offer is already filled' USING ERRCODE='40001'; END IF;
 PERFORM release_customer_funds(p_user,offer.id,'Customer cancelled internal market offer');
 UPDATE internal_market_offers SET state='cancelled' WHERE id=p_offer;
 INSERT INTO internal_market_offer_events(offer_id,sequence,state) VALUES(p_offer,2,'cancelled');
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),p_user,'market.offer.cancelled');
END; $$;

CREATE OR REPLACE FUNCTION settle_internal_market_order(p_order uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE o execution_orders; q execution_quotes; r fund_reservations; existing execution_settlements;
 source_custody uuid; target_custody uuid; target_account uuid; fee_account uuid; maker_account uuid; maker_source_account uuid;
 maker_user uuid; maker_offer internal_market_offers; journal uuid; lines jsonb; source_name text; match_source text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('internal-market-matching',0));
 SELECT f.* INTO r FROM fund_reservations f JOIN execution_orders e ON e.id=f.id WHERE e.id=p_order FOR UPDATE OF f;
 IF NOT FOUND THEN RAISE EXCEPTION 'Order not found' USING ERRCODE='P0002'; END IF;
 SELECT * INTO o FROM execution_orders WHERE id=p_order;
 SELECT * INTO q FROM execution_quotes WHERE id=o.quote_id;
 IF q.provider<>'internal_market' OR q.market_provider IS DISTINCT FROM 'coinpaprika' THEN RAISE EXCEPTION 'Internal market quote required' USING ERRCODE='22023'; END IF;
 SELECT * INTO existing FROM execution_settlements WHERE order_id=p_order;
 IF FOUND THEN RETURN existing.journal_id; END IF;
 IF q.expires_at<=clock_timestamp() OR EXISTS(SELECT 1 FROM execution_order_events WHERE order_id=p_order AND state='cancelled') OR NOT EXISTS(SELECT 1 FROM fund_reservation_states WHERE id=p_order AND state='held') THEN RAISE EXCEPTION 'Order is expired or no longer held' USING ERRCODE='40001'; END IF;
 SELECT id INTO target_account FROM ledger_accounts WHERE user_id=o.user_id AND asset=q.target_symbol AND kind='customer_liability';
 IF target_account IS NULL THEN
  INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES(gen_random_uuid(),q.target_symbol,'customer_liability',o.user_id) ON CONFLICT DO NOTHING;
  SELECT id INTO target_account FROM ledger_accounts WHERE user_id=o.user_id AND asset=q.target_symbol AND kind='customer_liability';
 END IF;
 -- Only consented offers with exact give quantity can match this first version;
 -- the maker's minimum receive must be met by the taker's quoted source amount.
 SELECT * INTO maker_offer FROM internal_market_offers
 WHERE state='open' AND user_id<>o.user_id AND give_asset=q.target_symbol AND want_asset=q.source_asset
   AND give_units=q.target_units AND min_want_units<=q.source_units
 ORDER BY min_want_units,created_at,id LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  maker_user:=maker_offer.user_id;maker_account:=maker_offer.id;match_source:='customer_offer';
 ELSE
  SELECT a.id INTO target_custody FROM ledger_accounts a JOIN ledger_account_balances b ON b.id=a.id
  WHERE a.kind='custody' AND a.user_id IS NULL AND a.asset=q.target_symbol AND b.debit_units::numeric>=q.target_units
  ORDER BY a.id LIMIT 1 FOR UPDATE OF a;
  IF target_custody IS NULL THEN RAISE EXCEPTION 'No customer offer or treasury inventory can fill this order' USING ERRCODE='22023'; END IF;
  match_source:='treasury';
 END IF;
 SELECT id INTO source_custody FROM ledger_accounts WHERE kind='custody' AND user_id IS NULL AND asset=q.source_asset ORDER BY id LIMIT 1;
 IF match_source='treasury' AND source_custody IS NULL THEN RAISE EXCEPTION 'Treasury settlement account is unavailable for source asset' USING ERRCODE='22023'; END IF;
 IF q.fee_units>0 THEN
  SELECT id INTO fee_account FROM ledger_accounts WHERE kind='fee' AND user_id IS NULL AND asset=q.source_asset ORDER BY id LIMIT 1;
  IF fee_account IS NULL THEN RAISE EXCEPTION 'Fee ledger account is unavailable' USING ERRCODE='22023'; END IF;
 END IF;
 IF match_source='treasury' THEN
  lines:=jsonb_build_array(
   jsonb_build_object('accountId',r.account_id,'asset',q.source_asset,'units',(q.source_units+q.fee_units)::text),
   jsonb_build_object('accountId',source_custody,'asset',q.source_asset,'units',(-q.source_units)::text),
   jsonb_build_object('accountId',target_custody,'asset',q.target_symbol,'units',q.target_units::text),
   jsonb_build_object('accountId',target_account,'asset',q.target_symbol,'units',(-q.target_units)::text));
 ELSE
  SELECT account_id INTO maker_account FROM fund_reservations WHERE id=maker_offer.id AND user_id=maker_user;
  IF maker_account IS NULL THEN RAISE EXCEPTION 'Customer offer reservation missing' USING ERRCODE='22023'; END IF;
  SELECT id INTO maker_source_account FROM ledger_accounts WHERE user_id=maker_user AND asset=q.source_asset AND kind='customer_liability';
  IF maker_source_account IS NULL THEN
   INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES(gen_random_uuid(),q.source_asset,'customer_liability',maker_user) ON CONFLICT DO NOTHING;
   SELECT id INTO maker_source_account FROM ledger_accounts WHERE user_id=maker_user AND asset=q.source_asset AND kind='customer_liability';
  END IF;
  PERFORM lock_customer_funds(maker_account);
  lines:=jsonb_build_array(
   jsonb_build_object('accountId',r.account_id,'asset',q.source_asset,'units',(q.source_units+q.fee_units)::text),
   jsonb_build_object('accountId',maker_source_account,'asset',q.source_asset,'units',(-q.source_units)::text),
   jsonb_build_object('accountId',maker_account,'asset',q.target_symbol,'units',q.target_units::text),
   jsonb_build_object('accountId',target_account,'asset',q.target_symbol,'units',(-q.target_units)::text));
 END IF;
 IF q.fee_units>0 THEN lines:=lines||jsonb_build_array(jsonb_build_object('accountId',fee_account,'asset',q.source_asset,'units',(-q.fee_units)::text)); END IF;
 PERFORM lock_customer_funds(target_account);
 journal:=ledger_post(gen_random_uuid(),'internal-market-settlement:'||p_order::text,'internal-market-order:'||p_order::text,lines,NULL);
 INSERT INTO execution_settlements(order_id,journal_id,outcome,evidence_ref,created_at) VALUES(p_order,journal,'filled','internal-market-order:'||p_order::text,now());
 INSERT INTO internal_market_counterparties(order_id,source,counterparty_user_id,counterparty_account_id,offer_id)
 VALUES(p_order,match_source,maker_user,CASE WHEN match_source='customer_offer' THEN maker_account ELSE target_custody END,CASE WHEN match_source='customer_offer' THEN maker_offer.id ELSE NULL END);
 IF match_source='customer_offer' THEN
  UPDATE internal_market_offers SET state='filled' WHERE id=maker_offer.id;
  INSERT INTO internal_market_offer_events(offer_id,sequence,state,execution_order_id) VALUES(maker_offer.id,2,'filled',p_order);
  PERFORM release_customer_funds(maker_user,maker_offer.id,'Customer offer matched and settled');
  INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),maker_user,'market.offer.filled');
 END IF;
 PERFORM release_customer_funds(r.user_id,p_order,'Internal market order settled');
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),r.user_id,'order.settled');
 RETURN journal;
END; $$;

CREATE OR REPLACE FUNCTION accept_internal_market_quote(p_id uuid,p_user uuid,p_quote uuid,p_key uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE q execution_quotes; journal uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('internal-market-matching',0));
 SELECT * INTO q FROM execution_quotes WHERE id=p_quote AND user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Quote not found' USING ERRCODE='P0002'; END IF;
 IF q.provider<>'internal_market' OR q.market_provider IS DISTINCT FROM 'coinpaprika' THEN RAISE EXCEPTION 'Internal market quote required' USING ERRCODE='22023'; END IF;
 SELECT s.journal_id INTO journal FROM execution_orders o JOIN execution_settlements s ON s.order_id=o.id WHERE o.quote_id=p_quote AND o.user_id=p_user;
 IF FOUND THEN RETURN journal; END IF;
 PERFORM accept_execution_quote(p_id,p_user,p_quote,p_key);
 SELECT settle_internal_market_order(id) INTO journal FROM execution_orders WHERE quote_id=p_quote AND user_id=p_user;
 RETURN journal;
END; $$;
REVOKE ALL ON internal_market_offers,internal_market_offer_events,internal_market_counterparties FROM PUBLIC;
REVOKE ALL ON FUNCTION create_internal_market_offer(uuid,uuid,text,text,text,text,uuid),cancel_internal_market_offer(uuid,uuid),settle_internal_market_order(uuid),accept_internal_market_quote(uuid,uuid,uuid,uuid) FROM PUBLIC;
