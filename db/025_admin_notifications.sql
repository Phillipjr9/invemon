-- Explicit attribution for customer-facing Admin operations. No email backfill.
ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_type_check CHECK(type IN ('welcome','sign_in','password_changed','support_received','workspace_saved','preview','trade_settled','withdrawal_requested','withdrawal_reviewing','withdrawal_approved','withdrawal_rejected','withdrawal_cancelled','deposit_credited','payment_failed','payment_expired','admin_balance_adjusted','admin_access_changed','admin_account_created','admin_setup_requested','admin_account_updated','secure_message','account_notice','admin_signup_alert','promotion_reward_pending','promotion_reward_approved','promotion_reward_rejected','withdrawal_sent','withdrawal_completed','withdrawal_failed','withdrawal_refunded'));
CREATE OR REPLACE FUNCTION enqueue_admin_account_email() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_type text;
BEGIN
 IF TG_TABLE_NAME='admin_balance_adjustments' THEN event_type:='admin_balance_adjusted';
 ELSE
  event_type:=CASE NEW.action WHEN 'staff.set' THEN 'admin_access_changed' WHEN 'user.create' THEN 'admin_account_created' WHEN 'setup.send' THEN 'admin_setup_requested' END;
 END IF;
 IF event_type IS NULL THEN RETURN NEW; END IF;
 INSERT INTO email_outbox(id,user_id,event_key,type,payload)
 VALUES(gen_random_uuid(),NEW.user_id,'admin-event:'||event_type||':'||NEW.id::text,event_type,jsonb_build_object('reference',NEW.id::text,'occurredAt',NEW.created_at))
 ON CONFLICT(event_key) DO NOTHING;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS admin_adjustment_email ON admin_balance_adjustments;
CREATE TRIGGER admin_adjustment_email AFTER INSERT ON admin_balance_adjustments FOR EACH ROW EXECUTE FUNCTION enqueue_admin_account_email();
DROP TRIGGER IF EXISTS admin_staff_email ON staff_management_events;
CREATE TRIGGER admin_staff_email AFTER INSERT ON staff_management_events FOR EACH ROW EXECUTE FUNCTION enqueue_admin_account_email();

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
 FROM staff_management_events e;
