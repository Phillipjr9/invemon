-- Extend the existing projection with durable manual payout attestations.
-- These are not independent bank or chain confirmations.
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
