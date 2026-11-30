-- Authenticated investment correspondence and targeted, plain-text notices.
CREATE TABLE IF NOT EXISTS communication_threads (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES app_users(id),
 subject text NOT NULL CHECK(length(subject) BETWEEN 3 AND 120),
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS communication_thread_owner ON communication_threads(user_id,updated_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS communication_messages (
 id uuid PRIMARY KEY,thread_id uuid NOT NULL REFERENCES communication_threads(id),actor_id uuid NOT NULL REFERENCES app_users(id),
 actor_role text NOT NULL CHECK(actor_role IN ('staff','customer')),
 visibility text NOT NULL CHECK(visibility IN ('public','internal')),
 message text NOT NULL CHECK(length(message) BETWEEN 1 AND 4000),created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(actor_role='staff' OR visibility='public')
);
CREATE INDEX IF NOT EXISTS communication_message_thread ON communication_messages(thread_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS customer_notices (
 id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES app_users(id),
 title text NOT NULL CHECK(length(title) BETWEEN 3 AND 120),body text NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
 active boolean NOT NULL DEFAULT true,revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_notice_owner ON customer_notices(user_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS customer_notice_dismissals (
 user_id uuid NOT NULL REFERENCES app_users(id),notice_id uuid NOT NULL REFERENCES customer_notices(id),
 created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,notice_id)
);
CREATE TABLE IF NOT EXISTS communication_events (
 id uuid PRIMARY KEY,actor_id uuid NOT NULL REFERENCES app_users(id),user_id uuid NOT NULL REFERENCES app_users(id),
 action text NOT NULL,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS communication_message_immutable ON communication_messages;
CREATE TRIGGER communication_message_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON communication_messages FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
DROP TRIGGER IF EXISTS communication_event_immutable ON communication_events;
CREATE TRIGGER communication_event_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON communication_events FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
CREATE OR REPLACE FUNCTION commit_communication(p_id uuid,p_actor uuid,p_user uuid,p_action text,p_data jsonb,p_staff boolean,p_super boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE prior communication_events; thread communication_threads; notice customer_notices; event_type text;
BEGIN
 p_data:=p_data||jsonb_build_object('_staff',p_staff);
 PERFORM pg_advisory_xact_lock(hashtextextended('communication-operation:'||p_id::text,0));
 -- Same lock as reassignment: old owners cannot write after ownership changes.
 PERFORM pg_advisory_xact_lock(hashtextextended('staff-user:'||p_user::text,0));
 IF p_staff THEN
  IF NOT p_super AND NOT admin_owns_customer(p_actor,p_user) THEN RAISE EXCEPTION 'Customer scope denied' USING ERRCODE='42501'; END IF;
 ELSE
  IF p_actor<>p_user OR p_action NOT IN ('message.send','notice.dismiss') THEN RAISE EXCEPTION 'Customer action denied' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO prior FROM communication_events WHERE id=p_id;
 IF FOUND THEN
  IF prior.actor_id<>p_actor OR prior.user_id<>p_user OR prior.action<>p_action OR prior.payload<>p_data THEN RAISE EXCEPTION 'Retry changed' USING ERRCODE='40001'; END IF;
  RETURN p_id;
 END IF;
 CASE p_action
 WHEN 'thread.create' THEN
  IF NOT p_staff THEN RAISE EXCEPTION 'Staff required' USING ERRCODE='42501'; END IF;
  INSERT INTO communication_threads(id,user_id,subject) VALUES(p_id,p_user,p_data->>'subject');
  INSERT INTO communication_messages(id,thread_id,actor_id,actor_role,visibility,message) VALUES(p_id,p_id,p_actor,'staff','public',p_data->>'message');
  event_type:='secure_message';
 WHEN 'message.send','thread.status' THEN
  SELECT * INTO thread FROM communication_threads WHERE id=(p_data->>'threadId')::uuid AND user_id=p_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Thread not found' USING ERRCODE='P0002'; END IF;
  IF thread.revision<>(p_data->>'revision')::integer THEN RAISE EXCEPTION 'Thread changed' USING ERRCODE='40001'; END IF;
  IF p_action='thread.status' THEN
   IF NOT p_staff THEN RAISE EXCEPTION 'Staff required' USING ERRCODE='42501'; END IF;
   UPDATE communication_threads SET status=p_data->>'status',revision=revision+1,updated_at=now() WHERE id=thread.id;
  ELSE
   IF thread.status<>'open' THEN RAISE EXCEPTION 'Thread closed' USING ERRCODE='40001'; END IF;
   IF NOT p_staff AND p_data->>'visibility'<>'public' THEN RAISE EXCEPTION 'Private notes require staff' USING ERRCODE='42501'; END IF;
   INSERT INTO communication_messages(id,thread_id,actor_id,actor_role,visibility,message) VALUES(p_id,thread.id,p_actor,CASE WHEN p_staff THEN 'staff' ELSE 'customer' END,p_data->>'visibility',p_data->>'message');
   UPDATE communication_threads SET revision=revision+1,updated_at=now() WHERE id=thread.id;
   IF p_staff AND p_data->>'visibility'='public' THEN event_type:='secure_message'; END IF;
  END IF;
 WHEN 'notice.publish' THEN
  IF NOT p_staff THEN RAISE EXCEPTION 'Staff required' USING ERRCODE='42501'; END IF;
  INSERT INTO customer_notices(id,user_id,title,body) VALUES(p_id,p_user,p_data->>'title',p_data->>'body');
  event_type:='account_notice';
 WHEN 'notice.withdraw','notice.dismiss' THEN
  SELECT * INTO notice FROM customer_notices WHERE id=(p_data->>'noticeId')::uuid AND user_id=p_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Notice not found' USING ERRCODE='P0002'; END IF;
  IF p_action='notice.withdraw' THEN
   IF NOT p_staff THEN RAISE EXCEPTION 'Staff required' USING ERRCODE='42501'; END IF;
   IF notice.revision<>(p_data->>'revision')::integer OR NOT notice.active THEN RAISE EXCEPTION 'Notice changed' USING ERRCODE='40001'; END IF;
   UPDATE customer_notices SET active=false,revision=revision+1,updated_at=now() WHERE id=notice.id;
  ELSE
   INSERT INTO customer_notice_dismissals(user_id,notice_id) VALUES(p_user,notice.id) ON CONFLICT DO NOTHING;
  END IF;
 ELSE RAISE EXCEPTION 'Unknown action' USING ERRCODE='22023';
 END CASE;
 INSERT INTO communication_events(id,actor_id,user_id,action,payload) VALUES(p_id,p_actor,p_user,p_action,p_data);
 IF event_type IS NOT NULL THEN
  INSERT INTO email_outbox(id,user_id,event_key,type,payload) VALUES(gen_random_uuid(),p_user,'communication:'||p_id::text,event_type,jsonb_build_object('reference',p_id::text,'occurredAt',now())) ON CONFLICT(event_key) DO NOTHING;
 END IF;
 RETURN p_id;
END; $$;
REVOKE ALL ON communication_threads,communication_messages,customer_notices,customer_notice_dismissals,communication_events FROM PUBLIC;
REVOKE ALL ON FUNCTION commit_communication(uuid,uuid,uuid,text,jsonb,boolean,boolean) FROM PUBLIC;

ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_type_check CHECK(type IN ('welcome','sign_in','password_changed','support_received','workspace_saved','preview','trade_settled','withdrawal_requested','withdrawal_reviewing','withdrawal_approved','withdrawal_rejected','withdrawal_cancelled','deposit_credited','payment_failed','payment_expired','admin_balance_adjusted','admin_access_changed','admin_account_created','admin_setup_requested','admin_account_updated','secure_message','account_notice','admin_signup_alert','promotion_reward_pending','promotion_reward_approved','promotion_reward_rejected','withdrawal_sent','withdrawal_completed','withdrawal_failed','withdrawal_refunded'));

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
 e.id::text,'activity','[]'::jsonb FROM customer_management_events e WHERE e.action<>'owner.set'
 UNION ALL SELECT 'communication:'||e.id::text,e.user_id,e.created_at,'communication',
 CASE WHEN e.action='notice.publish' THEN 'New account notice' ELSE 'New secure message' END,
 'Open Secure messages in your account Activity to review this update. Message content is not included in email.',
 e.id::text,'activity','[]'::jsonb FROM communication_events e
 WHERE e.payload->>'_staff'='true' AND (e.action IN ('thread.create','notice.publish') OR (e.action='message.send' AND e.payload->>'visibility'='public'));
