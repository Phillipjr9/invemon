import {liveDepositsEnabled} from './funding.mjs';
import {destinationEncryptionConfigured} from './withdrawals.mjs';
import {executionAdapters} from './execution-adapters.mjs';
import {requireAdmin} from './admin-roles.mjs';
import {schemaReadiness} from './operations.mjs';
import {emailConfigured,dispatchNotifications} from './notifications.mjs';
import {HttpError,checkPassword,randomUUID} from './core.mjs';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export async function adminOperationsView(sql,user,view,query={}){
 requireAdmin(user,{superOnly:true});
 if(view==='directory'){
  const before=query.before||null;if(before!==null&&!uuid(before))throw new HttpError(400,'Invalid directory cursor.');
  const rows=await sql`SELECT id,email,email_verified_at,created_at FROM app_users WHERE (${before}::uuid IS NULL OR id<${before}::uuid) ORDER BY id DESC LIMIT 31`;
  return {customers:rows.slice(0,30),nextCursor:rows.length>30?rows[29].id:null,limit:30};
 }
 if(view==='operations'){
  const schema=await schemaReadiness(sql);
  const counts=await sql`SELECT (SELECT count(*)::int FROM app_users) AS customers,
   (SELECT count(*)::int FROM staff_access WHERE active) AS active_staff,
   (SELECT count(*)::int FROM support_requests WHERE status NOT IN ('closed','resolved')) AS open_support,
   (SELECT count(*)::int FROM communication_threads WHERE status='open') AS open_conversations,
   (SELECT count(*)::int FROM customer_notices WHERE active) AS active_notices,
   (SELECT count(*)::int FROM email_outbox WHERE status='pending') AS pending_email,
   (SELECT count(*)::int FROM email_outbox WHERE status='failed') AS failed_email,
   (SELECT count(*)::int FROM funding_requests WHERE environment='production' AND provider_status='finished' AND credited_journal_id IS NULL) AS unsettled_credits`;
  const enabled=name=>process.env[name]==='true';
  return {asOf:new Date().toISOString(),counts:counts[0],schema,configuration:{email:emailConfigured(),emailWorker:!!process.env.CRON_SECRET&&process.env.CRON_SECRET.length>=32,balanceAdjustments:enabled('ADMIN_BALANCE_ADJUSTMENTS_ENABLED'),internalTrading:enabled('INTERNAL_TRADING_ENABLED'),liveDeposits:liveDepositsEnabled(),withdrawalSubmission:enabled('WITHDRAWALS_ENABLED')&&destinationEncryptionConfigured(),manualPayoutRecording:enabled('MANUAL_WITHDRAWAL_PAYOUTS_ENABLED')&&destinationEncryptionConfigured(),manualPayoutOutcomes:enabled('MANUAL_WITHDRAWAL_OUTCOMES_ENABLED'),executionAdapters:Object.keys(executionAdapters).length>0,maintenanceWrites:enabled('MAINTENANCE_WRITES_ENABLED')},supportAccess:(process.env.SUPPORT_AGENT_IDS||'').split(',').map(v=>v.trim()).includes(user.id)};
 }
 if(view==='deliveries'){
  const status=query.status||'';if(!['','pending','processing','accepted','failed','expired','skipped'].includes(status))throw new HttpError(400,'Invalid delivery status.');
  // Never expose payloads: account-link messages can contain security links.
  const messages=await sql`SELECT e.id,e.user_id,u.email,e.type,e.status,e.attempts,e.last_error,e.created_at,e.accepted_at,e.next_attempt_at FROM email_outbox e JOIN app_users u ON u.id=e.user_id WHERE (${status}='' OR e.status=${status}) ORDER BY e.created_at DESC,e.id DESC LIMIT 100`;
  return {messages,limit:100,configured:emailConfigured()};
 }
 if(view==='audit'){
  const sources=['security','staff','customer','balance','withdrawal','inventory','communication'];
  const source=query.source||'',search=query.search||'',actor=query.actor||'',from=query.from||'',to=query.to||'';
  const validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&!value.startsWith('0000')&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
  if(typeof source!=='string'||source&&!sources.includes(source)||typeof search!=='string'||search.length>100||typeof actor!=='string'||actor&&!uuid(actor)||typeof from!=='string'||from&&!validDate(from)||typeof to!=='string'||to&&!validDate(to)||from&&to&&from>to)throw new HttpError(400,'Invalid audit filters. Use a source, up to 100 search characters, account UUID and valid UTC dates.');
  let cursor=null;
  if(query.before){
   try{if(typeof query.before!=='string'||query.before.length>500)throw new Error();cursor=JSON.parse(Buffer.from(query.before,'base64url').toString('utf8'));if(!uuid(cursor.id)||!sources.includes(cursor.source)||typeof cursor.created_at!=='string'||!Number.isFinite(Date.parse(cursor.created_at)))throw new Error();const time=new Date(cursor.created_at);if(time.getUTCFullYear()<1||time.getUTCFullYear()>9999)throw new Error();cursor.created_at=time.toISOString();}catch{throw new HttpError(400,'Invalid audit cursor.');}
  }
  const rows=await sql`SELECT * FROM (
   SELECT id,created_at,'security'::text AS source,action,user_id AS actor_id,NULL::uuid AS subject_id FROM security_events
   UNION ALL SELECT id,created_at,'staff',action,actor_id,user_id FROM staff_management_events
   UNION ALL SELECT id,created_at,'customer',action,actor_id,user_id FROM customer_management_events
   UNION ALL SELECT id,created_at,'communication',action,actor_id,user_id FROM communication_events
   UNION ALL SELECT id,created_at,'balance','balance.adjustment',actor_id,user_id FROM admin_balance_adjustments
   UNION ALL SELECT id,created_at,'withdrawal',decision,actor_id,reservation_id FROM admin_review_events
   UNION ALL SELECT id,created_at,'inventory',action,actor_id,subject_id FROM dealer_admin_events
  ) events WHERE (${source}='' OR source=${source}) AND (${search}='' OR strpos(lower(action),lower(${search}))>0)
   AND (${actor}='' OR actor_id=NULLIF(${actor},'')::uuid)
   AND (${from}='' OR created_at>=NULLIF(${from},'')::date AT TIME ZONE 'UTC')
   AND (${to}='' OR created_at<(NULLIF(${to},'')::date+1) AT TIME ZONE 'UTC')
   AND (${cursor===null} OR (created_at,id,source)<(${cursor?.created_at||null}::timestamptz,${cursor?.id||null}::uuid,${cursor?.source||null}::text))
   ORDER BY created_at DESC,id DESC,source DESC LIMIT 101`;
  const events=rows.slice(0,100),last=events[events.length-1];
  const nextCursor=rows.length>100?Buffer.from(JSON.stringify({id:last.id,created_at:last.created_at,source:last.source})).toString('base64url'):null;
  return {events,nextCursor,limit:100,filters:{source,search,actor,from,to},timezone:'UTC'};
 }
 throw new HttpError(400,'Invalid operations view.');
}
export async function dispatchAdminEmailBatch(sql,user,input){
 requireAdmin(user,{superOnly:true});
 if(input.acknowledged!==true)throw new HttpError(400,'Acknowledge the bounded email delivery attempt.');
 if(!await checkPassword(input.currentPassword,user.password_hash))throw new HttpError(401,'Confirm your current password.');
 if(!emailConfigured())throw new HttpError(503,'Email delivery is not configured.');
 // Persist intent before side effects. Existing worker leases, consent, age,
 // backoff, attempt caps and provider idempotency remain authoritative.
 await sql`INSERT INTO security_events(id,user_id,action) VALUES(${randomUUID()},${user.id},'admin.email.dispatch_due')`;
 return {...await dispatchNotifications({limit:3}),notice:'Attempted up to three due messages. Accepted is not inbox delivery. Terminal, expired and backoff-protected messages are not reset.'};
}
