-- Customer administration uses investment portfolios, never deposit/credit products.
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS access_status text NOT NULL DEFAULT 'active' CHECK(access_status IN ('active','suspended','archived'));
CREATE TABLE IF NOT EXISTS customer_admin_assignments (
 user_id uuid PRIMARY KEY REFERENCES app_users(id),
 owner_id uuid REFERENCES app_users(id),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_assignment_owner ON customer_admin_assignments(owner_id,user_id);
INSERT INTO customer_admin_assignments(user_id,owner_id)
 SELECT user_id,actor_id FROM staff_management_events WHERE action='user.create'
 ON CONFLICT(user_id) DO NOTHING;
CREATE OR REPLACE FUNCTION assign_invited_customer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.action='user.create' THEN
  INSERT INTO customer_admin_assignments(user_id,owner_id) VALUES(NEW.user_id,NEW.actor_id) ON CONFLICT(user_id) DO NOTHING;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS invited_customer_owner ON staff_management_events;
CREATE TRIGGER invited_customer_owner AFTER INSERT ON staff_management_events FOR EACH ROW EXECUTE FUNCTION assign_invited_customer();
CREATE OR REPLACE FUNCTION admin_owns_customer(p_actor uuid,p_user uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM customer_admin_assignments WHERE user_id=p_user AND owner_id=p_actor)
$$;
CREATE TABLE IF NOT EXISTS customer_management_events (
 id uuid PRIMARY KEY,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 action text NOT NULL,
 payload jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS customer_management_immutable ON customer_management_events;
CREATE TRIGGER customer_management_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON customer_management_events FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
CREATE TABLE IF NOT EXISTS investment_portfolios (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES app_users(id),
 label text NOT NULL CHECK(length(label) BETWEEN 2 AND 100),
 strategy text NOT NULL CHECK(strategy IN ('crypto','diversified','goal_based')),
 status text NOT NULL CHECK(status IN ('open','paused','closed')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS investment_portfolio_owner ON investment_portfolios(user_id,created_at);
-- Serialize access revocation with new session issuance; resets do not bypass this.
CREATE OR REPLACE FUNCTION active_account_session_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_status text;
BEGIN
 SELECT access_status INTO current_status FROM app_users WHERE id=NEW.user_id FOR SHARE;
 IF current_status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Account access is restricted' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS active_account_session ON app_sessions;
CREATE TRIGGER active_account_session BEFORE INSERT OR UPDATE ON app_sessions FOR EACH ROW EXECUTE FUNCTION active_account_session_guard();
CREATE OR REPLACE FUNCTION manage_investment_customer(p_id uuid,p_actor uuid,p_user uuid,p_action text,p_data jsonb,p_revision integer,p_super boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE prior customer_management_events; target app_users; portfolio investment_portfolios; current_revision integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('customer-operation:'||p_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('staff-user:'||p_user::text,0));
 SELECT * INTO target FROM app_users WHERE id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Customer not found' USING ERRCODE='P0002'; END IF;
 IF EXISTS(SELECT 1 FROM staff_access WHERE user_id=p_user AND active) OR p_actor=p_user THEN RAISE EXCEPTION 'Staff accounts require staff management' USING ERRCODE='42501'; END IF;
 IF NOT p_super AND (NOT admin_owns_customer(p_actor,p_user) OR p_action IN ('owner.set','access.set')) THEN RAISE EXCEPTION 'Customer scope denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM customer_management_events WHERE id=p_id;
 IF FOUND THEN
  IF prior.actor_id<>p_actor OR prior.user_id<>p_user OR prior.action<>p_action OR prior.payload<>p_data THEN RAISE EXCEPTION 'Retry details changed' USING ERRCODE='40001'; END IF;
  RETURN p_user;
 END IF;
 CASE p_action
 WHEN 'profile.update' THEN
  IF target.profile IS DISTINCT FROM p_data->'expectedProfile' THEN RAISE EXCEPTION 'Profile changed' USING ERRCODE='40001'; END IF;
  UPDATE app_users SET profile=jsonb_set(profile,'{name}',to_jsonb(p_data->>'name')) WHERE id=p_user;
 WHEN 'access.set' THEN
  IF target.access_status<>p_data->>'expectedStatus' THEN RAISE EXCEPTION 'Access changed' USING ERRCODE='40001'; END IF;
  UPDATE app_users SET access_status=p_data->>'status' WHERE id=p_user;
  DELETE FROM app_sessions WHERE user_id=p_user;
 WHEN 'sessions.revoke' THEN DELETE FROM app_sessions WHERE user_id=p_user;
 WHEN 'owner.set' THEN
  SELECT revision INTO current_revision FROM customer_admin_assignments WHERE user_id=p_user FOR UPDATE;
  IF coalesce(current_revision,0)<>p_revision THEN RAISE EXCEPTION 'Owner changed' USING ERRCODE='40001'; END IF;
  INSERT INTO customer_admin_assignments(user_id,owner_id) VALUES(p_user,(p_data->>'ownerId')::uuid)
  ON CONFLICT(user_id) DO UPDATE SET owner_id=excluded.owner_id,revision=customer_admin_assignments.revision+1,updated_at=now();
 WHEN 'portfolio.create' THEN
  INSERT INTO investment_portfolios(id,user_id,label,strategy,status) VALUES(p_id,p_user,p_data->>'label',p_data->>'strategy','open');
 WHEN 'portfolio.update' THEN
  SELECT * INTO portfolio FROM investment_portfolios WHERE id=(p_data->>'portfolioId')::uuid AND user_id=p_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Portfolio not found' USING ERRCODE='P0002'; END IF;
  IF portfolio.revision<>p_revision THEN RAISE EXCEPTION 'Portfolio changed' USING ERRCODE='40001'; END IF;
  IF portfolio.status='closed' THEN RAISE EXCEPTION 'Closed portfolios are immutable' USING ERRCODE='40001'; END IF;
  UPDATE investment_portfolios SET label=p_data->>'label',status=p_data->>'status',revision=revision+1,updated_at=now() WHERE id=portfolio.id;
 ELSE RAISE EXCEPTION 'Unsupported operation' USING ERRCODE='22023';
 END CASE;
 INSERT INTO customer_management_events(id,actor_id,user_id,action,payload) VALUES(p_id,p_actor,p_user,p_action,p_data);
 RETURN p_user;
END; $$;
REVOKE ALL ON customer_admin_assignments,customer_management_events,investment_portfolios FROM PUBLIC;
REVOKE ALL ON FUNCTION manage_investment_customer(uuid,uuid,uuid,text,jsonb,integer,boolean) FROM PUBLIC;

CREATE OR REPLACE VIEW customer_activity_events AS
 WITH owned AS (
 SELECT acc.user_id,e.journal_id,e.asset,(-sum(e.units))::text AS units,a.decimals
 FROM ledger_entries e JOIN ledger_accounts acc ON acc.id=e.account_id JOIN ledger_assets a ON a.code=e.asset
 WHERE acc.kind='customer_liability' GROUP BY acc.user_id,e.journal_id,e.asset,a.decimals
 )
 SELECT 'journal:'||j.id::text AS id,o.user_id,j.created_at,'accounting'::text AS kind,
 CASE WHEN EXISTS(SELECT 1 FROM admin_balance_adjustments aa WHERE aa.journal_id=j.id) THEN 'Manual balance update' WHEN j.reverses IS NULL THEN 'Accounting entry posted' ELSE 'Reversal entry posted' END AS title,
 CASE WHEN EXISTS(SELECT 1 FROM admin_balance_adjustments aa WHERE aa.journal_id=j.id) THEN 'Your ledger balance was manually updated. This is not a provider-confirmed deposit or payment.' ELSE 'Posted accounting change; not independent proof of settlement.' END::text AS description,
 j.id::text AS reference,'activity'::text AS destination,
 jsonb_agg(jsonb_build_object('asset',o.asset,'units',o.units,'decimals',o.decimals) ORDER BY o.asset) AS amounts
 FROM ledger_journals j JOIN owned o ON o.journal_id=j.id GROUP BY j.id,o.user_id,j.created_at,j.reverses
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
 e.id::text,'activity','[]'::jsonb FROM customer_management_events e WHERE e.action<>'owner.set';

ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_type_check CHECK(type IN ('welcome','sign_in','password_changed','support_received','workspace_saved','preview','trade_settled','withdrawal_requested','withdrawal_reviewing','withdrawal_approved','withdrawal_rejected','withdrawal_cancelled','deposit_credited','payment_failed','payment_expired','admin_balance_adjusted','admin_access_changed','admin_account_created','admin_setup_requested','admin_account_updated','secure_message','account_notice','admin_signup_alert','promotion_reward_pending','promotion_reward_approved','promotion_reward_rejected','withdrawal_sent','withdrawal_completed','withdrawal_failed','withdrawal_refunded'));
CREATE OR REPLACE FUNCTION notify_customer_management() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.action<>'owner.set' THEN
  INSERT INTO email_outbox(id,user_id,event_key,type,payload) VALUES(gen_random_uuid(),NEW.user_id,'customer-management:'||NEW.id::text,'admin_account_updated',jsonb_build_object('reference',NEW.id::text,'occurredAt',NEW.created_at)) ON CONFLICT(event_key) DO NOTHING;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS customer_management_email ON customer_management_events;
CREATE TRIGGER customer_management_email AFTER INSERT ON customer_management_events FOR EACH ROW EXECUTE FUNCTION notify_customer_management();
