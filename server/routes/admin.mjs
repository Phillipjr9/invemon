import {revealWithdrawalDestination} from '../admin-withdrawal-destination.mjs';
import {websiteTraffic} from '../website-traffic.mjs';
import {manualPayout} from '../admin-withdrawal-payouts.mjs';
import {communicationView,writeCommunication} from '../communications.mjs';
import {promotionAdminView,managePromotion} from '../promotions.mjs';
import {customerManagementView,manageCustomer,requireCustomerScope} from '../admin-customer-management.mjs';
import {adminOperationsView,dispatchAdminEmailBatch,changeIncidentControl} from '../admin-operations.mjs';
import {staffView,manageStaff,previewAdminEmail,sendCustomerEmail} from '../admin-staff.mjs';
import {customerWorkspace,adjustCustomerBalance} from '../admin-customers.mjs';
import {generateCustomerActivity,activityGenerationHistory} from '../admin-activity-generator.mjs';
import {requireAdmin,adminPermissions} from '../admin-roles.mjs';
import {attemptUserNotifications} from '../notifications.mjs';
import {adminSignupNotificationsView,manageAdminSignupNotifications} from '../admin-notifications.mjs';
import {inventoryView,inventoryChange} from '../admin-inventory.mjs';
import {db,headers,guard,session,body,HttpError,fail,rateLimit,randomUUID,audit} from '../core.mjs';
import {decryptBankProof} from '../bank-transfer-proof.mjs';
import {queueAdminPaymentAlert} from '../admin-payment-alerts.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export default async function handler(req,res){
 headers(res);
 try{
  guard(req,['GET','POST']);const user=await session(req);const role=requireAdmin(user);
  // Background reads must not exhaust the stricter counter for sensitive writes.
  await rateLimit(req,req.method==='GET'?`admin-read-${user.id}`:`admin-${user.id}`,req.method==='GET'?480:20);const sql=db();
  if(req.method==='GET'){
   const view=req.query?.view||'queue';
   if(view==='website-traffic'){requireAdmin(user,{superOnly:true});return res.status(200).json(await websiteTraffic());}
   if(view==='communications')return res.status(200).json(await communicationView(sql,user,req.query,true));
   if(view==='customer-management')return res.status(200).json(await customerManagementView(sql,user,req.query?.id));
   if(['operations','deliveries','audit','directory','ledger'].includes(view))return res.status(200).json(await adminOperationsView(sql,user,view,req.query));
   if(view==='staff')return res.status(200).json(await staffView(sql,user,req.query?.search||'',req.query?.usersBefore??null,req.query?.eventsBefore??null));
   if(view==='signups')return res.status(200).json(await adminSignupNotificationsView(sql,user,req.query));
   if(view==='promotions')return res.status(200).json(await promotionAdminView(sql,user,req.query));
   const permission={analytics:'analytics',deposits:'deposits',orders:'orders',customers:'customers',account:'customers','customer-workspace':'customers',history:'withdrawals'}[view];if(permission)requireAdmin(user,{permission});
   if(view==='inventory')requireAdmin(user,{permission:'orders'});
   if(view==='customer-workspace')return res.status(200).json({...await customerWorkspace(sql,user,req.query?.id),...await activityGenerationHistory(sql,user,req.query?.id)});
   if(view==='analytics'){
    const rows=await sql`WITH reporting_window AS (SELECT (date_trunc('day',now() AT TIME ZONE 'UTC')-interval '29 days') AT TIME ZONE 'UTC' AS start_at)
     SELECT 'deposits' AS series,to_char(f.created_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS label,count(*)::int AS count
      FROM funding_requests f,reporting_window w WHERE f.environment='production' AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,f.user_id)) AND f.created_at>=w.start_at AND f.created_at<=now() GROUP BY label
     UNION ALL
     SELECT 'trades',to_char(s.created_at AT TIME ZONE 'UTC','YYYY-MM-DD'),count(*)::int
      FROM dealer_trades s,reporting_window w
      WHERE (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,s.user_id)) AND s.created_at>=w.start_at AND s.created_at<=now() GROUP BY 2
     UNION ALL
     SELECT 'withdrawals',r.state,count(*)::int FROM fund_reservation_states r,reporting_window w
      WHERE r.purpose='withdrawal' AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,r.user_id)) AND r.created_at>=w.start_at AND r.created_at<=now() GROUP BY r.state ORDER BY 1,2`;
    return res.status(200).json({rows,days:30,timezone:'UTC',asOf:new Date().toISOString()});
   }
   if(view==='bank-transfers'){
    requireAdmin(user,{permission:'deposits'});
    const transfers=await sql`SELECT t.id,t.user_id,u.email,t.method,t.amount_usd::text,t.transfer_date,t.bank_reference,t.proof_mime,t.proof_name,t.status,t.admin_note,t.confirmed_at,t.credited_at,t.created_at FROM bank_transfer_submissions t JOIN app_users u ON u.id=t.user_id WHERE (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,t.user_id)) ORDER BY t.created_at DESC,t.id DESC LIMIT 100`;
    return res.status(200).json({transfers});
   }
   if(view==='deposits'){
    const search=req.query?.search??'',before=req.query?.before??null;
    if(typeof search!=='string'||search.length>100||before!==null&&(typeof before!=='string'||!uuid.test(before)))throw new HttpError(400,'Invalid deposit search or cursor.');
    const term=search.trim();
    const deposits=await sql`SELECT f.id,f.user_id,f.amount_usd::text,f.status,f.provider_id,f.provider_payment_id,f.provider_status,f.reconciliation_status,f.credited_journal_id,f.created_at,f.updated_at,
     (SELECT count(*)::int FROM funding_events e WHERE e.request_id=f.id) AS callback_count,
     CASE WHEN f.credited_journal_id IS NOT NULL AND f.provider_status='refunded' THEN 'refund_after_credit'
      WHEN f.credited_journal_id IS NOT NULL THEN 'credited'
      WHEN f.provider_status='finished' THEN 'settled_without_credit'
      WHEN f.updated_at<now()-interval '24 hours' THEN 'stale_uncredited'
      ELSE 'pending' END AS attention
     FROM funding_requests f JOIN app_users u ON u.id=f.user_id WHERE f.environment='production' AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,f.user_id))
     AND (${term}='' OR strpos(lower(u.email),lower(${term}))>0 OR strpos(lower(f.id::text),lower(${term}))>0 OR strpos(lower(f.user_id::text),lower(${term}))>0 OR strpos(lower(coalesce(f.provider_id,'')),lower(${term}))>0 OR strpos(lower(coalesce(f.provider_payment_id,'')),lower(${term}))>0)
     AND (${before}::uuid IS NULL OR (f.created_at,f.id)<(SELECT c.created_at,c.id FROM funding_requests c WHERE c.id=${before}::uuid AND c.environment='production' AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,c.user_id))))
     ORDER BY f.created_at DESC,f.id DESC LIMIT 101`;
    const page=deposits.slice(0,100);
    return res.status(200).json({deposits:page,nextCursor:deposits.length>100?page[page.length-1].id:null,limit:100,readOnly:true});
   }
   if(view==='inventory')return res.status(200).json(await inventoryView(sql));
   if(view==='orders'){
    const search=req.query?.search??'',before=req.query?.before??null;
    if(typeof search!=='string'||search.length>100||before!==null&&(typeof before!=='string'||!uuid.test(before)))throw new HttpError(400,'Invalid order search or cursor.');
    const term=search.trim();
    const orders=await sql`SELECT o.id,o.created_at,u.email,q.operation,q.provider,q.source_asset,q.source_units::text,q.fee_units::text,a.decimals,q.target_symbol,
     d.claimed_at,
     CASE WHEN EXISTS(SELECT 1 FROM execution_order_events e WHERE e.order_id=o.id AND e.state='cancelled') THEN 'cancelled' WHEN EXISTS(SELECT 1 FROM execution_settlements s WHERE s.order_id=o.id AND s.outcome='filled') THEN 'settled_filled' WHEN EXISTS(SELECT 1 FROM execution_settlements s WHERE s.order_id=o.id AND s.outcome='cancelled_partial') THEN 'settled_partial' WHEN EXISTS(SELECT 1 FROM execution_fills f WHERE f.order_id=o.id) THEN 'fills_pending_settlement' WHEN EXISTS(SELECT 1 FROM execution_dispatch_events e WHERE e.order_id=o.id AND e.state='submitted') THEN 'submitted' WHEN EXISTS(SELECT 1 FROM execution_dispatch_events e WHERE e.order_id=o.id AND e.state='uncertain') THEN 'uncertain' WHEN d.order_id IS NOT NULL THEN 'dispatch_pending' WHEN q.expires_at<=now() THEN 'quote_expired' ELSE 'queued' END AS state,
     r.state AS funds_state
     FROM execution_orders o JOIN app_users u ON u.id=o.user_id JOIN execution_quotes q ON q.id=o.quote_id JOIN ledger_assets a ON a.code=q.source_asset JOIN fund_reservation_states r ON r.id=o.id LEFT JOIN execution_dispatches d ON d.order_id=o.id
     WHERE (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,o.user_id))
     AND (${term}='' OR strpos(lower(u.email),lower(${term}))>0 OR strpos(lower(o.id::text),lower(${term}))>0 OR strpos(lower(q.target_symbol),lower(${term}))>0 OR strpos(lower(q.provider),lower(${term}))>0)
     AND (${before}::uuid IS NULL OR (o.created_at,o.id)<(SELECT c.created_at,c.id FROM execution_orders c WHERE c.id=${before}::uuid AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,c.user_id))))
     ORDER BY o.created_at DESC,o.id DESC LIMIT 101`;
    const page=orders.slice(0,100);
    return res.status(200).json({orders:page,nextCursor:orders.length>100?page[page.length-1].id:null,limit:100,manualFillEnabled:false});
   }
   if(view==='customers'){
    const search=String(req.query?.search||'').trim();if(search.length<3||search.length>100)throw new HttpError(400,'Search using 3–100 characters of an email or account ID.');
    const customers=await sql`SELECT id,email,email_verified_at,created_at FROM app_users WHERE (strpos(lower(email),lower(${search}))>0 OR id::text=${search}) AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,id)) ORDER BY created_at DESC,id DESC LIMIT 30`;
    return res.status(200).json({customers,limit:30});
   }
   if(view==='account'){
    await requireCustomerScope(sql,user,req.query?.id);
    const id=req.query?.id;if(typeof id!=='string'||!uuid.test(id))throw new HttpError(400,'Invalid account ID.');
    const customers=await sql`SELECT id,email,email_verified_at,created_at FROM app_users WHERE id=${id}`;
    if(!customers.length)throw new HttpError(404,'Account not found.');
    const balances=await sql`SELECT b.asset,b.total_units,b.reserved_units,b.available_units,a.decimals FROM ledger_spendable_balances b JOIN ledger_assets a ON a.code=b.asset WHERE b.user_id=${id} ORDER BY b.asset`;
    return res.status(200).json({customer:customers[0],balances});
   }
   if(view==='history'){
    if(typeof req.query?.id!=='string'||!uuid.test(req.query.id))throw new HttpError(400,'Invalid reservation ID.');
    if(role!=='super_admin'&&!(await sql`SELECT id FROM fund_reservations WHERE id=${req.query?.id}::uuid AND admin_owns_customer(${user.id}::uuid,user_id)`).length)throw new HttpError(404,'Withdrawal not found.');
    const id=req.query?.id;if(typeof id!=='string'||!uuid.test(id))throw new HttpError(400,'Invalid reservation ID.');
    const events=await sql`SELECT id,reservation_id,revision,actor_id,decision,note,created_at FROM admin_review_events WHERE reservation_id=${id} ORDER BY revision DESC LIMIT 50`;
    return res.status(200).json({events,limit:50});
   }
   if(view!=='queue')throw new HttpError(400,'Invalid admin view.');
   const search=req.query?.search??'',status=req.query?.status??'all',before=req.query?.before??null;
   if(typeof search!=='string'||search.length>100||typeof status!=='string'||!['all','pending','approved','rejected'].includes(status)||before!==null&&(typeof before!=='string'||!uuid.test(before)))throw new HttpError(400,'Invalid withdrawal filters or cursor.');
   const term=search.trim();
   const requests=await sql`SELECT r.id,r.user_id,u.email,r.asset,r.units::text,a.decimals,r.state,r.created_at,d.label AS destination_label,d.masked AS destination_masked,d.kind AS destination_kind,coalesce(e.revision,0) AS revision,coalesce(e.decision,'pending') AS decision, p.actor_id AS payout_actor_id, (sent.withdrawal_id IS NOT NULL) AS payout_recorded, (completed.withdrawal_id IS NOT NULL) AS payout_completed, failure.reason AS failure_reason, (refund.withdrawal_id IS NOT NULL) AS refund_recorded
    FROM fund_reservation_states r LEFT JOIN withdrawal_requests w ON w.id=r.id LEFT JOIN withdrawal_destinations d ON d.id=w.destination_id JOIN app_users u ON u.id=r.user_id JOIN ledger_assets a ON a.code=r.asset
    LEFT JOIN LATERAL(SELECT revision,decision FROM admin_review_events WHERE reservation_id=r.id ORDER BY revision DESC LIMIT 1)e ON true
    LEFT JOIN withdrawal_payout_preparations p ON p.withdrawal_id=r.id LEFT JOIN withdrawal_payout_records sent ON sent.withdrawal_id=r.id LEFT JOIN withdrawal_payout_completions completed ON completed.withdrawal_id=r.id LEFT JOIN withdrawal_payout_failures failure ON failure.withdrawal_id=r.id LEFT JOIN withdrawal_payout_refunds refund ON refund.withdrawal_id=r.id
    WHERE r.purpose='withdrawal' AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,r.user_id))
    AND (${term}='' OR strpos(lower(u.email),lower(${term}))>0 OR strpos(lower(r.id::text),lower(${term}))>0 OR strpos(lower(r.asset),lower(${term}))>0)
    AND (${status}='all' OR (${status}='pending' AND r.state='held' AND coalesce(e.decision,'pending') IN ('pending','reviewing')) OR (${status}='approved' AND e.decision='approved') OR (${status}='rejected' AND e.decision='rejected'))
    AND (${before}::uuid IS NULL OR (r.created_at,r.id)<(SELECT c.created_at,c.id FROM fund_reservations c WHERE c.id=${before}::uuid AND c.purpose='withdrawal' AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,c.user_id))))
    ORDER BY r.created_at DESC,r.id DESC LIMIT 101`;
   const authorized=adminPermissions(user).includes('withdrawals'),page=authorized?requests.slice(0,100):[];
   return res.status(200).json({requests:page,nextCursor:authorized&&requests.length>100?page[page.length-1].id:null,limit:100,payoutsEnabled:process.env.MANUAL_WITHDRAWAL_PAYOUTS_ENABLED==='true',outcomesEnabled:process.env.MANUAL_WITHDRAWAL_OUTCOMES_ENABLED==='true',actorId:user.id,role,permissions:adminPermissions(user)});
  }
  const input=body(req);if(input.action==='bank-transfer-proof-download'){requireAdmin(user,{permission:'deposits'});if(typeof input.id!=='string'||!uuid.test(input.id))throw new HttpError(400,'Invalid transfer reference.');const rows=await sql`SELECT t.* FROM bank_transfer_submissions t WHERE t.id=${input.id} AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,t.user_id))`;if(!rows[0])throw new HttpError(404,'Transfer proof not found.');const file=decryptBankProof(rows[0]);await audit(user.id,'bank_transfer_proof_viewed');return res.status(200).json({name:rows[0].proof_name,mime:rows[0].proof_mime,data:file.toString('base64')});}if(input.action==='bank-transfer-review'){requireAdmin(user,{permission:'deposits'});if(typeof input.id!=='string'||!uuid.test(input.id)||!['under_review','confirmed','rejected'].includes(input.status)||typeof input.note!=='string'||input.note.length>1000)throw new HttpError(400,'Invalid transfer review.');const rows=await sql`UPDATE bank_transfer_submissions SET status=${input.status},admin_note=${input.note.trim()||null},confirmed_at=CASE WHEN ${input.status}='confirmed' THEN COALESCE(confirmed_at,now()) ELSE NULL END,updated_at=now() WHERE id=${input.id} AND status<>'credited' AND (${role==='super_admin'} OR admin_owns_customer(${user.id}::uuid,user_id)) RETURNING id,user_id,method,amount_usd::text,bank_reference`;if(!rows.length)throw new HttpError(404,'Transfer not found or already credited.');await audit(user.id,`bank_transfer_${input.status}`);if(input.status==='confirmed'){const row=rows[0],admins=await queueAdminPaymentAlert(sql,{eventId:row.id,method:row.method,amount:`$${Number(row.amount_usd).toFixed(2)}`,reference:row.id,status:'Bank transfer confirmed by Admin'});await Promise.all(admins.map(adminId=>attemptUserNotifications(adminId)));}return res.status(200).json({updated:true});}if(input.action==='reveal-withdrawal-destination')return res.status(200).json(await revealWithdrawalDestination(sql,user,input));if(input.action==='manual-withdrawal-payout')return res.status(200).json(await manualPayout(sql,user,input));if(input.action==='promotion')return res.status(200).json(await managePromotion(sql,user,input));if(input.action==='signup-notifications')return res.status(200).json(await manageAdminSignupNotifications(sql,user,input));if(input.action==='communication')return res.status(200).json(await writeCommunication(sql,user,input,true));if(input.action==='customer-management')return res.status(200).json(await manageCustomer(sql,user,input));if(input.action==='incident-control')return res.status(200).json(await changeIncidentControl(sql,user,input));if(input.action==='dispatch-due-emails')return res.status(200).json(await dispatchAdminEmailBatch(sql,user,input));if(input.action==='staff-management')return res.status(200).json(await manageStaff(sql,user,input,req));if(input.action==='email-template-preview')return res.status(200).json(previewAdminEmail(user,input));if(input.action==='customer-email')return res.status(200).json(await sendCustomerEmail(sql,user,input,req));if(input.action==='balance-adjustment')return res.status(200).json(await adjustCustomerBalance(sql,user,input));if(input.action==='generate-activity'){requireAdmin(user,{permission:'customers'});return res.status(200).json(await generateCustomerActivity(sql,user,input));}if(input.action==='inventory'){requireAdmin(user,{permission:'orders'});return res.status(200).json(await inventoryChange(sql,user,input));}
  if(input.action==='review')requireAdmin(user,{superOnly:true});
  if(input.action!=='review')throw new HttpError(400,'Unsupported admin action.');
  if(typeof input.id!=='string'||!uuid.test(input.id)||!Number.isInteger(input.revision)||input.revision<0||!['reviewing','approved','rejected'].includes(input.decision)||typeof input.note!=='string'||input.note.trim().length<1||input.note.length>2000)throw new HttpError(400,'Provide a request, revision, decision and a note of 1–2,000 characters.');
  try{
   const result=await sql`SELECT admin_review_withdrawal(${randomUUID()}::uuid,${input.id}::uuid,${user.id}::uuid,${input.revision},${input.decision},${input.note.trim()}) AS revision`;
   try{
    const recipients=await sql`SELECT user_id FROM withdrawal_requests WHERE id=${input.id}`;
    if(recipients[0])await attemptUserNotifications(recipients[0].user_id);
   }catch(error){console.error('Withdrawal email dispatch deferred',{code:error.code});}
   return res.status(200).json({revision:result[0].revision,payoutInitiated:false});
  }catch(error){
   if(error.code==='40001')throw new HttpError(409,'This request changed or is no longer held. Reload before reviewing.');
   if(error.code==='P0002')throw new HttpError(404,'Withdrawal request not found.');
   throw error;
  }
 }catch(error){return fail(res,error);}
}
