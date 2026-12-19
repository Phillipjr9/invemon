-- Atomic treasury-backed internal execution for live market-reference quotes.
-- Customer orders can only settle when a real business custody balance exists.
CREATE OR REPLACE FUNCTION settle_internal_market_order(p_order uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE o execution_orders; q execution_quotes; r fund_reservations; existing execution_settlements;
 source_custody uuid; target_custody uuid; target_account uuid; fee_account uuid; journal uuid; lines jsonb;
BEGIN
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
 SELECT a.id INTO target_custody FROM ledger_accounts a JOIN ledger_account_balances b ON b.id=a.id WHERE a.kind='custody' AND a.user_id IS NULL AND a.asset=q.target_symbol AND b.debit_units::numeric>=q.target_units ORDER BY a.id LIMIT 1 FOR UPDATE OF a;
 IF target_custody IS NULL THEN RAISE EXCEPTION 'Treasury inventory is insufficient for this asset' USING ERRCODE='22023'; END IF;
 SELECT id INTO source_custody FROM ledger_accounts WHERE kind='custody' AND user_id IS NULL AND asset=q.source_asset ORDER BY id LIMIT 1;
 IF source_custody IS NULL THEN RAISE EXCEPTION 'Treasury settlement account is unavailable for source asset' USING ERRCODE='22023'; END IF;
 IF q.fee_units>0 THEN
  SELECT id INTO fee_account FROM ledger_accounts WHERE kind='fee' AND user_id IS NULL AND asset=q.source_asset ORDER BY id LIMIT 1;
  IF fee_account IS NULL THEN RAISE EXCEPTION 'Fee ledger account is unavailable' USING ERRCODE='22023'; END IF;
 END IF;
 PERFORM lock_customer_funds(id) FROM ledger_accounts WHERE id IN(r.account_id,target_account) ORDER BY id;
 SELECT * INTO existing FROM execution_settlements WHERE order_id=p_order;
 IF FOUND THEN RETURN existing.journal_id; END IF;
 lines:=jsonb_build_array(
  jsonb_build_object('accountId',r.account_id,'asset',q.source_asset,'units',(q.source_units+q.fee_units)::text),
  jsonb_build_object('accountId',source_custody,'asset',q.source_asset,'units',(-q.source_units)::text),
  jsonb_build_object('accountId',target_custody,'asset',q.target_symbol,'units',q.target_units::text),
  jsonb_build_object('accountId',target_account,'asset',q.target_symbol,'units',(-q.target_units)::text));
 IF q.fee_units>0 THEN lines:=lines||jsonb_build_array(jsonb_build_object('accountId',fee_account,'asset',q.source_asset,'units',(-q.fee_units)::text)); END IF;
 journal:=ledger_post(gen_random_uuid(),'internal-market-settlement:'||p_order::text,'internal-market-order:'||p_order::text,lines,NULL);
 INSERT INTO execution_settlements(order_id,journal_id,outcome,evidence_ref,created_at) VALUES(p_order,journal,'filled','internal-market-order:'||p_order::text,now());
 PERFORM release_customer_funds(r.user_id,p_order,'Internal market order settled from treasury');
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),r.user_id,'order.settled');
 RETURN journal;
END; $$;

CREATE OR REPLACE FUNCTION accept_internal_market_quote(p_id uuid,p_user uuid,p_quote uuid,p_key uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE q execution_quotes; order_id uuid; journal uuid;
BEGIN
 SELECT * INTO q FROM execution_quotes WHERE id=p_quote AND user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Quote not found' USING ERRCODE='P0002'; END IF;
 IF q.provider<>'internal_market' OR q.market_provider IS DISTINCT FROM 'coinpaprika' THEN RAISE EXCEPTION 'Internal market quote required' USING ERRCODE='22023'; END IF;
 SELECT s.journal_id INTO journal FROM execution_orders o JOIN execution_settlements s ON s.order_id=o.id WHERE o.quote_id=p_quote AND o.user_id=p_user;
 IF FOUND THEN RETURN journal; END IF;
 PERFORM 1 FROM ledger_accounts a JOIN ledger_account_balances b ON b.id=a.id WHERE a.kind='custody' AND a.user_id IS NULL AND a.asset=q.target_symbol AND b.debit_units::numeric>=q.target_units FOR UPDATE OF a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Treasury inventory is insufficient for this asset' USING ERRCODE='22023'; END IF;
 order_id:=accept_execution_quote(p_id,p_user,p_quote,p_key);
 journal:=settle_internal_market_order(order_id);
 RETURN journal;
END; $$;
REVOKE ALL ON FUNCTION settle_internal_market_order(uuid),accept_internal_market_quote(uuid,uuid,uuid,uuid) FROM PUBLIC;
