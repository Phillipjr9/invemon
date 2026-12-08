-- Narrow incident controls for new withdrawal submissions and internal trades.
-- Row locks serialize a pause with writes already in progress. No financial
-- records, existing holds, or accepted transactions are modified.
CREATE TABLE IF NOT EXISTS incident_controls (
 feature text PRIMARY KEY CHECK(feature IN ('withdrawals','internal_trading')),
 paused boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES app_users(id)
);
INSERT INTO incident_controls(feature) VALUES('withdrawals'),('internal_trading') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS incident_control_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 feature text NOT NULL REFERENCES incident_controls(feature),
 paused boolean NOT NULL,
 revision integer NOT NULL CHECK(revision>1),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 10 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(feature,revision)
);
DROP TRIGGER IF EXISTS incident_control_events_immutable ON incident_control_events;
CREATE TRIGGER incident_control_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON incident_control_events FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
CREATE OR REPLACE FUNCTION set_incident_control(p_feature text,p_paused boolean,p_revision integer,p_actor uuid,p_reason text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE next_revision integer;
BEGIN
 IF p_feature IS NULL OR p_feature NOT IN ('withdrawals','internal_trading') OR p_paused IS NULL OR p_revision IS NULL OR p_actor IS NULL OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 10 AND 1000 THEN RAISE EXCEPTION 'Invalid incident control change' USING ERRCODE='22023'; END IF;
 UPDATE incident_controls SET paused=p_paused,revision=revision+1,updated_at=clock_timestamp(),updated_by=p_actor WHERE feature=p_feature AND revision=p_revision AND paused<>p_paused RETURNING revision INTO next_revision;
 IF next_revision IS NULL THEN RAISE EXCEPTION 'Incident control state changed or unchanged' USING ERRCODE='40001'; END IF;
 INSERT INTO incident_control_events(feature,paused,revision,actor_id,reason) VALUES(p_feature,p_paused,next_revision,p_actor,trim(p_reason));
 RETURN next_revision;
END; $$;
CREATE OR REPLACE FUNCTION incident_control_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE feature_name text; stopped boolean;
BEGIN
 feature_name:=CASE TG_TABLE_NAME WHEN 'withdrawal_requests' THEN 'withdrawals' ELSE 'internal_trading' END;
 SELECT paused INTO stopped FROM incident_controls WHERE feature=feature_name FOR SHARE;
 IF NOT FOUND OR stopped THEN RAISE EXCEPTION 'New action temporarily paused' USING ERRCODE='P0010'; END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS incident_withdrawal_guard ON withdrawal_requests;
CREATE TRIGGER incident_withdrawal_guard BEFORE INSERT ON withdrawal_requests FOR EACH ROW EXECUTE FUNCTION incident_control_guard();
DROP TRIGGER IF EXISTS incident_quote_guard ON dealer_quotes;
CREATE TRIGGER incident_quote_guard BEFORE INSERT ON dealer_quotes FOR EACH ROW EXECUTE FUNCTION incident_control_guard();
DROP TRIGGER IF EXISTS incident_trade_guard ON dealer_trades;
CREATE TRIGGER incident_trade_guard BEFORE INSERT ON dealer_trades FOR EACH ROW EXECUTE FUNCTION incident_control_guard();
REVOKE ALL ON incident_controls,incident_control_events FROM PUBLIC;
REVOKE ALL ON FUNCTION set_incident_control(text,boolean,integer,uuid,text),incident_control_guard() FROM PUBLIC;
