-- Manual corrections are distinct from provider-confirmed deposits.
CREATE TABLE IF NOT EXISTS admin_adjustment_accounts (
 asset text PRIMARY KEY REFERENCES ledger_assets(code),
 account_id uuid NOT NULL UNIQUE REFERENCES ledger_accounts(id)
);
CREATE TABLE IF NOT EXISTS admin_balance_adjustments (
 id uuid PRIMARY KEY,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 asset text NOT NULL REFERENCES ledger_assets(code),
 delta_units numeric NOT NULL CHECK(delta_units=trunc(delta_units) AND delta_units<>0 AND abs(delta_units)<1e38),
 expected_units numeric NOT NULL,
 before_units numeric NOT NULL,
 after_units numeric NOT NULL,
 reason text NOT NULL CHECK(length(reason) BETWEEN 10 AND 2000),
 evidence_ref text NOT NULL CHECK(length(evidence_ref) BETWEEN 3 AND 200),
 journal_id uuid NOT NULL UNIQUE REFERENCES ledger_journals(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_adjustment_evidence ON admin_balance_adjustments(evidence_ref);
DROP TRIGGER IF EXISTS admin_adjustment_immutable ON admin_balance_adjustments;
CREATE TRIGGER admin_adjustment_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_balance_adjustments FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
DROP TRIGGER IF EXISTS admin_adjustment_accounts_immutable ON admin_adjustment_accounts;
CREATE TRIGGER admin_adjustment_accounts_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON admin_adjustment_accounts FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
CREATE OR REPLACE FUNCTION admin_adjust_customer_balance(p_id uuid,p_actor uuid,p_user uuid,p_asset text,p_delta text,p_expected text,p_reason text,p_evidence text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE previous admin_balance_adjustments; customer_account uuid; clearing_account uuid; current_units numeric; journal uuid;
BEGIN
 IF p_delta IS NULL OR p_delta !~ '^-?[1-9][0-9]{0,37}$' OR p_expected IS NULL OR p_expected !~ '^-?(0|[1-9][0-9]{0,77})$' OR length(trim(p_reason)) NOT BETWEEN 10 AND 2000 OR p_reason IS NULL OR length(trim(p_evidence)) NOT BETWEEN 3 AND 200 OR p_evidence IS NULL THEN
  RAISE EXCEPTION 'Invalid adjustment parameters' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('admin-adjustment:'||p_id::text,0));
 SELECT * INTO previous FROM admin_balance_adjustments WHERE id=p_id;
 IF FOUND THEN
  IF previous.actor_id<>p_actor OR previous.user_id<>p_user OR previous.asset<>p_asset OR previous.delta_units<>p_delta::numeric OR previous.expected_units<>p_expected::numeric OR previous.reason<>trim(p_reason) OR previous.evidence_ref<>trim(p_evidence) THEN
   RAISE EXCEPTION 'Adjustment key reused with different details' USING ERRCODE='40001';
  END IF;
  RETURN previous.journal_id;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM app_users WHERE id=p_user) OR NOT EXISTS(SELECT 1 FROM ledger_assets WHERE code=p_asset) THEN RAISE EXCEPTION 'Customer or asset not found' USING ERRCODE='P0002'; END IF;
 -- Serialize clearing registration only with other adjustments; never mutate an asset mapping.
 PERFORM pg_advisory_xact_lock(hashtextextended('admin-adjustment-asset:'||p_asset,0));
 SELECT account_id INTO clearing_account FROM admin_adjustment_accounts WHERE asset=p_asset;
 IF clearing_account IS NULL THEN
  clearing_account:=gen_random_uuid();
  INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES(clearing_account,p_asset,'clearing',NULL);
  INSERT INTO admin_adjustment_accounts VALUES(p_asset,clearing_account);
 END IF;
 INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES(gen_random_uuid(),p_asset,'customer_liability',p_user) ON CONFLICT DO NOTHING;
 SELECT id INTO STRICT customer_account FROM ledger_accounts WHERE user_id=p_user AND asset=p_asset;
 PERFORM lock_customer_funds(customer_account);
 SELECT total_units::numeric INTO current_units FROM ledger_spendable_balances WHERE id=customer_account;
 IF current_units<>p_expected::numeric THEN RAISE EXCEPTION 'Balance changed; reload before adjusting' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM ledger_spendable_balances WHERE id=customer_account AND available_units::numeric+p_delta::numeric<0) THEN RAISE EXCEPTION 'Adjustment would spend reserved or unavailable funds' USING ERRCODE='40001'; END IF;
 journal:=ledger_post(gen_random_uuid(),'admin-adjustment:'||p_id::text,'admin-adjustment:'||p_id::text,
  jsonb_build_array(jsonb_build_object('accountId',customer_account,'asset',p_asset,'units',(-p_delta::numeric)::text),jsonb_build_object('accountId',clearing_account,'asset',p_asset,'units',(p_delta::numeric)::text)),NULL);
 INSERT INTO admin_balance_adjustments VALUES(p_id,p_actor,p_user,p_asset,p_delta::numeric,p_expected::numeric,current_units,current_units+p_delta::numeric,trim(p_reason),trim(p_evidence),journal,now());
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),p_actor,'admin.customer.balance_adjusted');
 RETURN journal;
END; $$;
REVOKE ALL ON admin_balance_adjustments,admin_adjustment_accounts FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_adjust_customer_balance(uuid,uuid,uuid,text,text,text,text,text) FROM PUBLIC;
