-- Exact atomic-unit quote rounding. Existing immutable quotes/trades are not modified.
CREATE OR REPLACE FUNCTION create_dealer_quote(p_id uuid,p_user uuid,p_pair uuid,p_units text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE p dealer_pairs; source_id uuid; target_id uuid; fee numeric; receiving numeric;
BEGIN
 IF p_units IS NULL OR p_units !~ '^[1-9][0-9]{0,37}$' THEN RAISE EXCEPTION 'Invalid source units' USING ERRCODE='22023'; END IF;
 SELECT * INTO p FROM dealer_pairs WHERE id=p_pair AND enabled AND valid_until>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Pair pricing unavailable' USING ERRCODE='22023'; END IF;
 IF p_units::numeric NOT BETWEEN p.min_units AND p.max_units THEN RAISE EXCEPTION 'Amount outside pair limits' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM ledger_accounts WHERE id=p.source_inventory AND asset=p.source_asset) OR NOT EXISTS(SELECT 1 FROM ledger_accounts WHERE id=p.target_inventory AND asset=p.target_asset) THEN RAISE EXCEPTION 'Pair inventory mismatch'; END IF;
 SELECT id INTO source_id FROM ledger_accounts WHERE user_id=p_user AND asset=p.source_asset AND kind='customer_liability';
 IF source_id IS NULL THEN RAISE EXCEPTION 'Source balance account unavailable' USING ERRCODE='22023'; END IF;
 SELECT id INTO target_id FROM ledger_accounts WHERE user_id=p_user AND asset=p.target_asset AND kind='customer_liability';
 IF target_id IS NULL THEN
  INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES(gen_random_uuid(),p.target_asset,'customer_liability',p_user) ON CONFLICT DO NOTHING;
  SELECT id INTO target_id FROM ledger_accounts WHERE user_id=p_user AND asset=p.target_asset AND kind='customer_liability';
 END IF;
 -- div() truncates a positive integer quotient exactly; numeric / can round up before floor().
 fee:=div(p_units::numeric*p.fee_bps+9999,10000);receiving:=div(p_units::numeric*p.rate_numerator,p.rate_denominator);
 IF receiving<=0 OR receiving>=1e78 THEN RAISE EXCEPTION 'Invalid receiving amount' USING ERRCODE='22023'; END IF;
 INSERT INTO dealer_quotes VALUES(p_id,p_user,p.id,source_id,target_id,p.source_inventory,p.target_inventory,p.source_asset,p.target_asset,p_units::numeric,fee,receiving,least(p.valid_until,clock_timestamp()+interval '30 seconds'),now());
 RETURN p_id;
END; $$;
REVOKE ALL ON FUNCTION create_dealer_quote(uuid,uuid,uuid,text) FROM PUBLIC;
