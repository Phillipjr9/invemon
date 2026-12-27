-- Isolated test database only. Set invemon.demo_user to a test account UUID first.
-- Intentionally outside db/ so production migrations cannot provision this asset.
DO $$
DECLARE
 uid uuid := current_setting('invemon.demo_user')::uuid;
 asset_code constant text := 'IUSD-DEMO:BSC-TESTNET';
 customer uuid;
 custody uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(972601);
 INSERT INTO ledger_assets(code,decimals) VALUES(asset_code,6) ON CONFLICT DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM ledger_assets WHERE code=asset_code AND decimals=6)
 THEN RAISE EXCEPTION 'Wrong demo precision'; END IF;
 SELECT id INTO custody FROM ledger_accounts WHERE asset=asset_code AND kind='custody' ORDER BY id LIMIT 1;
 IF custody IS NULL THEN
  INSERT INTO ledger_accounts(id,asset,kind) VALUES(gen_random_uuid(),asset_code,'custody') RETURNING id INTO custody;
 END IF;
 INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES(gen_random_uuid(),asset_code,'customer_liability',uid) ON CONFLICT DO NOTHING;
 SELECT id INTO STRICT customer FROM ledger_accounts WHERE asset=asset_code AND user_id=uid;
 PERFORM ledger_post(gen_random_uuid(),'iusd-demo:'||uid,'testnet-grant:'||uid,
  jsonb_build_array(jsonb_build_object('accountId',customer,'asset',asset_code,'units','-100000000'),
                    jsonb_build_object('accountId',custody,'asset',asset_code,'units','100000000')),NULL);
END $$;
