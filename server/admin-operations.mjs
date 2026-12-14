import {liveDepositsEnabled} from './funding.mjs';
import {destinationEncryptionConfigured} from './withdrawals.mjs';
import {executionAdapters} from './execution-adapters.mjs';
import {requireAdmin} from './admin-roles.mjs';
import {schemaReadiness} from './operations.mjs';
import {emailConfigured,dispatchNotifications} from './notifications.mjs';
import {HttpError,randomUUID} from './core.mjs';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export async function adminOperationsView(sql,user,view,query={}){
 requireAdmin(user,{superOnly:true});
 if(view==='directory'){
  const before=query.before||null;if(before!==null&&!uuid(before))throw new HttpError(400,'Invalid directory cursor.');
  const rows=await sql`SELECT id,email,email_verified_at,created_at FROM app_users WHERE (${before}::uuid IS NULL OR id<${before}::uuid) ORDER BY id DESC LIMIT 31`;
  return {customers:rows.slice(0,30),nextCursor:rows.length>30?rows[29].id:null,limit:30};
 }
 if(view==='ledger'){
  const search=query.search??'',before=query.before??null;
  if(typeof search!=='string'||search.length>100||before!==null&&!uuid(before))throw new HttpError(400,'Invalid ledger search or cursor.');
  const term=search.trim();
  // Page by journal, not by line, so entries of a balanced journal stay together.
  // Return only explicit reconciliation references, never payloads or evidence documents.
  const rows=await sql`SELECT j.id,j.created_at,j.reverses,
   (SELECT jsonb_agg(jsonb_build_object('line',e.line,'accountId',e.account_id,'kind',a.kind,'userId',a.user_id,'email',u.email,'asset',e.asset,'units',e.units::text,'decimals',asset.decimals) ORDER BY e.line)
    FROM ledger_entries e JOIN ledger_accounts a ON a.id=e.account_id AND a.asset=e.asset JOIN ledger_assets asset ON asset.code=e.asset LEFT JOIN app_users u ON u.id=a.user_id WHERE e.journal_id=j.id) AS entries,
   (SELECT coalesce(jsonb_agg(jsonb_build_object('source',x.source,'reference',x.reference) ORDER BY x.source,x.reference),'[]'::jsonb) FROM (
     SELECT 'Deposit provider invoice'::text AS source,f.provider_id AS reference FROM funding_requests f WHERE f.credited_journal_id=j.id AND f.environment='production'
     UNION ALL SELECT 'Deposit provider payment'::text,f.provider_payment_id FROM funding_requests f WHERE f.credited_journal_id=j.id AND f.environment='production' AND f.provider_payment_id IS NOT NULL
     UNION ALL SELECT 'Operator-reported payout reference (unverified)'::text,p.transfer_reference FROM withdrawal_payout_records p WHERE p.journal_id=j.id
     UNION ALL SELECT 'Execution settlement evidence reference'::text,s.evidence_ref FROM execution_settlements s WHERE s.journal_id=j.id
   ) x WHERE x.reference IS NOT NULL) AS external_references
   FROM ledger_journals j
   WHERE (${term}='' OR strpos(lower(j.id::text),lower(${term}))>0 OR EXISTS(SELECT 1 FROM ledger_entries e JOIN ledger_accounts a ON a.id=e.account_id AND a.asset=e.asset LEFT JOIN app_users u ON u.id=a.user_id WHERE e.journal_id=j.id AND (strpos(lower(e.asset),lower(${term}))>0 OR strpos(lower(a.id::text),lower(${term}))>0 OR strpos(lower(coalesce(a.user_id::text,'')),lower(${term}))>0 OR strpos(lower(coalesce(u.email,'')),lower(${term}))>0))
    OR EXISTS(SELECT 1 FROM funding_requests f WHERE f.credited_journal_id=j.id AND f.environment='production' AND (strpos(lower(coalesce(f.provider_id,'')),lower(${term}))>0 OR strpos(lower(coalesce(f.provider_payment_id,'')),lower(${term}))>0))
    OR EXISTS(SELECT 1 FROM withdrawal_payout_records p WHERE p.journal_id=j.id AND strpos(lower(p.transfer_reference),lower(${term}))>0)
    OR EXISTS(SELECT 1 FROM execution_settlements s WHERE s.journal_id=j.id AND strpos(lower(s.evidence_ref),lower(${term}))>0))
   AND (${before}::uuid IS NULL OR (j.created_at,j.id)<(SELECT c.created_at,c.id FROM ledger_journals c WHERE c.id=${before}::uuid))
   ORDER BY j.created_at DESC,j.id DESC LIMIT 31`;
  const journals=rows.slice(0,30);return {journals,nextCursor:rows.length>30?journals[29].id:null,limit:30};
 }
 if(view==='operations'){
  const schema=await schemaReadiness(sql);
  const counts=await sql`SELECT (SELECT count(*)::int FROM app_users) AS customers,
   (SELECT count(*)::int FROM staff_access WHERE active) AS active_staff,
   (SELECT count(*)::int FROM support_requests WHERE status NOT IN ('closed','resolved')) AS open_support,
   (SELECT count(*)::int FROM communication_threads WHERE status='open') AS open_conversations,
   (SELECT count(*)::int FROM customer_notices WHERE active) AS active_notices,
   (SELECT count(*)::int FROM signup_alert_jobs WHERE processed_at IS NULL) AS pending_signup_alert_jobs,
   (SELECT count(*)::int FROM email_outbox WHERE status='pending') AS pending_email,
   (SELECT count(*)::int FROM email_outbox WHERE status='failed') AS failed_email,
   (SELECT count(*)::int FROM email_outbox WHERE status='expired') AS expired_email,
   (SELECT count(*)::int FROM funding_requests WHERE environment='production' AND provider_status='finished' AND credited_journal_id IS NULL) AS unsettled_credits,
   (SELECT count(*)::int FROM funding_requests WHERE environment='production' AND provider_status='refunded' AND credited_journal_id IS NOT NULL) AS refunded_credits,
   (SELECT count(*)::int FROM promotion_rewards r WHERE NOT EXISTS(SELECT 1 FROM promotion_decisions d WHERE d.reward_id=r.id)) AS pending_rewards,
   (SELECT count(*)::int FROM fund_reservation_states r LEFT JOIN LATERAL(SELECT decision FROM admin_review_events e WHERE e.reservation_id=r.id ORDER BY revision DESC LIMIT 1)d ON true WHERE r.purpose='withdrawal' AND r.state='held' AND coalesce(d.decision,'pending') IN ('pending','reviewing')) AS pending_withdrawals,
   (SELECT count(*)::int FROM withdrawal_payout_preparations p WHERE NOT EXISTS(SELECT 1 FROM withdrawal_payout_records s WHERE s.withdrawal_id=p.withdrawal_id) AND NOT EXISTS(SELECT 1 FROM withdrawal_payout_failures f WHERE f.withdrawal_id=p.withdrawal_id)) AS prepared_unsent,
   (SELECT count(*)::int FROM withdrawal_payout_failures f WHERE NOT f.unsent AND NOT EXISTS(SELECT 1 FROM withdrawal_payout_refunds r WHERE r.withdrawal_id=f.withdrawal_id)) AS returns_pending,
   (SELECT count(*)::int FROM withdrawal_payout_records s WHERE NOT EXISTS(SELECT 1 FROM withdrawal_payout_completions c WHERE c.withdrawal_id=s.withdrawal_id) AND NOT EXISTS(SELECT 1 FROM withdrawal_payout_failures f WHERE f.withdrawal_id=s.withdrawal_id)) AS sent_unconfirmed,
   (SELECT count(*)::int FROM withdrawal_payout_preparations p WHERE p.created_at<now()-interval '24 hours' AND NOT EXISTS(SELECT 1 FROM withdrawal_payout_records s WHERE s.withdrawal_id=p.withdrawal_id) AND NOT EXISTS(SELECT 1 FROM withdrawal_payout_failures f WHERE f.withdrawal_id=p.withdrawal_id)) AS prepared_over_24h,
   (SELECT count(*)::int FROM ledger_spendable_balances WHERE available_units::numeric<0) AS negative_available_accounts`;
  const controls=await sql`SELECT feature,paused,revision,updated_at,updated_by FROM incident_controls ORDER BY feature`;
  const [emailWorker]=await sql`SELECT completed_at,outcome,accepted,failed,skipped FROM email_worker_status WHERE singleton=true`;
  const enabled=name=>process.env[name]==='true';
  return {incidentControls:controls,emailWorker:emailWorker||null,asOf:new Date().toISOString(),counts:counts[0],schema,configuration:{email:emailConfigured(),emailWorker:!!process.env.CRON_SECRET&&process.env.CRON_SECRET.length>=32,balanceAdjustments:enabled('ADMIN_BALANCE_ADJUSTMENTS_ENABLED'),internalTrading:enabled('INTERNAL_TRADING_ENABLED'),liveDeposits:liveDepositsEnabled(),withdrawalSubmission:enabled('WITHDRAWALS_ENABLED')&&destinationEncryptionConfigured(),manualPayoutRecording:enabled('MANUAL_WITHDRAWAL_PAYOUTS_ENABLED')&&destinationEncryptionConfigured(),manualPayoutOutcomes:enabled('MANUAL_WITHDRAWAL_OUTCOMES_ENABLED'),executionAdapters:Object.keys(executionAdapters).length>0,maintenanceWrites:enabled('MAINTENANCE_WRITES_ENABLED')},supportAccess:(process.env.SUPPORT_AGENT_IDS||'').split(',').map(v=>v.trim()).includes(user.id)};
 }
 if(view==='deliveries'){
  const status=query.status||'',before=query.before??null;
  if(typeof status!=='string'||!['','pending','processing','accepted','failed','expired','skipped'].includes(status)||before!==null&&!uuid(before))throw new HttpError(400,'Invalid delivery status or cursor.');
  // Never expose payloads: account-link messages can contain security links.
  const messages=await sql`SELECT e.id,e.user_id,u.email,e.type,e.status,e.attempts,e.last_error,e.created_at,e.accepted_at,e.next_attempt_at FROM email_outbox e JOIN app_users u ON u.id=e.user_id WHERE (${status}='' OR e.status=${status}) AND (${before}::uuid IS NULL OR (e.created_at,e.id)<(SELECT c.created_at,c.id FROM email_outbox c WHERE c.id=${before}::uuid)) ORDER BY e.created_at DESC,e.id DESC LIMIT 101`;
  const page=messages.slice(0,100);
  return {messages:page,nextCursor:messages.length>100?page[page.length-1].id:null,limit:100,configured:emailConfigured()};
 }
 if(view==='audit'){
  const sources=['security','staff','customer','balance','withdrawal','inventory','communication','payout_prepared','payout_access','payout_sent','payout_completed','payout_failed','payout_refunded','destination_access','reward_decision','reward_reversal','reward_settings','team','contact_settings','incident_control'];
  const source=query.source||'',search=query.search||'',actor=query.actor||'',from=query.from||'',to=query.to||'';
  const validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&!value.startsWith('0000')&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
  if(typeof source!=='string'||source&&!sources.includes(source)||typeof search!=='string'||search.length>100||typeof actor!=='string'||actor&&!uuid(actor)||typeof from!=='string'||from&&!validDate(from)||typeof to!=='string'||to&&!validDate(to)||from&&to&&from>to)throw new HttpError(400,'Invalid audit filters. Use a source, up to 100 search characters, account UUID and valid UTC dates.');
  let cursor=null;
  if(query.before){
   try{if(typeof query.before!=='string'||query.before.length>500)throw new Error();cursor=JSON.parse(Buffer.from(query.before,'base64url').toString('utf8'));if(!uuid(cursor.id)||!sources.includes(cursor.source)||typeof cursor.created_at!=='string'||!Number.isFinite(Date.parse(cursor.created_at)))throw new Error();const time=new Date(cursor.created_at);if(time.getUTCFullYear()<1||time.getUTCFullYear()>9999||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(cursor.created_at)||time.toISOString().slice(0,19)!==cursor.created_at.slice(0,19))throw new Error();}catch{throw new HttpError(400,'Invalid audit cursor.');}
  }
  // Keep microseconds in the cursor: JavaScript Date rounds to milliseconds,
  // which would otherwise skip events at a page boundary.
  const rows=await sql`SELECT events.*,to_char(events.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time FROM (
   SELECT id,created_at,'security'::text AS source,action,user_id AS actor_id,NULL::uuid AS subject_id FROM security_events
   UNION ALL SELECT id,created_at,'staff',action,actor_id,user_id FROM staff_management_events
   UNION ALL SELECT id,created_at,'customer',action,actor_id,user_id FROM customer_management_events
   UNION ALL SELECT id,created_at,'communication',action,actor_id,user_id FROM communication_events
   UNION ALL SELECT id,created_at,'balance','balance.adjustment',actor_id,user_id FROM admin_balance_adjustments
   UNION ALL SELECT id,created_at,'withdrawal',decision,actor_id,reservation_id FROM admin_review_events
   UNION ALL SELECT id,created_at,'inventory',action,actor_id,subject_id FROM dealer_admin_events
   UNION ALL SELECT withdrawal_id,created_at,'payout_prepared','payout.prepared',actor_id,withdrawal_id FROM withdrawal_payout_preparations
   UNION ALL SELECT id,created_at,'payout_access','payout.destination_revealed',actor_id,withdrawal_id FROM withdrawal_payout_accesses
   UNION ALL SELECT withdrawal_id,created_at,'payout_sent','payout.sent_recorded',actor_id,withdrawal_id FROM withdrawal_payout_records
   UNION ALL SELECT withdrawal_id,created_at,'payout_completed','payout.completion_recorded',actor_id,withdrawal_id FROM withdrawal_payout_completions
   UNION ALL SELECT withdrawal_id,created_at,'payout_failed','payout.failure_recorded',actor_id,withdrawal_id FROM withdrawal_payout_failures
   UNION ALL SELECT withdrawal_id,created_at,'payout_refunded','payout.return_recorded',actor_id,withdrawal_id FROM withdrawal_payout_refunds
   UNION ALL SELECT id,created_at,'destination_access','withdrawal.destination_revealed',actor_id,withdrawal_id FROM withdrawal_destination_review_accesses
   UNION ALL SELECT reward_id,created_at,'reward_decision','reward.'||decision,actor_id,reward_id FROM promotion_decisions
   UNION ALL SELECT reward_id,created_at,'reward_reversal','reward.reversed',actor_id,reward_id FROM promotion_reward_reversals
   UNION ALL SELECT id,created_at,'reward_settings','reward.settings_changed',actor_id,NULL::uuid FROM promotion_setting_events
   UNION ALL SELECT request_id,created_at,'team','team.profile_changed',actor_id,profile_id FROM homepage_team_events
   UNION ALL SELECT id,created_at,'contact_settings','contact.settings_changed',actor_id,NULL::uuid FROM chat_contact_events
   UNION ALL SELECT id,created_at,'incident_control','control.'||feature||CASE WHEN paused THEN '.paused' ELSE '.resumed' END,actor_id,NULL::uuid FROM incident_control_events
  ) events WHERE (${source}='' OR source=${source}) AND (${search}='' OR strpos(lower(action),lower(${search}))>0)
   AND (${actor}='' OR actor_id=NULLIF(${actor},'')::uuid)
   AND (${from}='' OR created_at>=NULLIF(${from},'')::date AT TIME ZONE 'UTC')
   AND (${to}='' OR created_at<(NULLIF(${to},'')::date+1) AT TIME ZONE 'UTC')
   AND (${cursor===null} OR (created_at,id,source)<(${cursor?.created_at||null}::timestamptz,${cursor?.id||null}::uuid,${cursor?.source||null}::text))
   ORDER BY created_at DESC,id DESC,source DESC LIMIT 101`;
  const events=rows.slice(0,100),last=events[events.length-1];
  const nextCursor=rows.length>100?Buffer.from(JSON.stringify({id:last.id,created_at:last.cursor_time,source:last.source})).toString('base64url'):null;
  return {events,nextCursor,limit:100,filters:{source,search,actor,from,to},timezone:'UTC'};
 }
 throw new HttpError(400,'Invalid operations view.');
}
export async function dispatchAdminEmailBatch(sql,user,input){
 requireAdmin(user,{superOnly:true});
 if(input.acknowledged!==true)throw new HttpError(400,'Acknowledge the bounded email delivery attempt.');
 if(!emailConfigured())throw new HttpError(503,'Email delivery is not configured.');
 // Persist intent before side effects. Existing worker leases, consent, age,
 // backoff, attempt caps and provider idempotency remain authoritative.
 await sql`INSERT INTO security_events(id,user_id,action) VALUES(${randomUUID()},${user.id},'admin.email.dispatch_due')`;
 return {...await dispatchNotifications({limit:3}),notice:'Attempted up to three due messages. Accepted is not inbox delivery. Terminal, expired and backoff-protected messages are not reset.'};
}

export async function changeIncidentControl(sql,user,input){
 requireAdmin(user,{superOnly:true});
 if(!['withdrawals','internal_trading'].includes(input.feature)||typeof input.paused!=='boolean'||!Number.isInteger(input.revision)||input.revision<1||typeof input.reason!=='string'||input.reason.trim().length<10||input.reason.trim().length>1000)throw new HttpError(400,'Select a control and provide a reason of 10–1,000 characters.');
 try{const [row]=await sql`SELECT set_incident_control(${input.feature},${input.paused},${input.revision}::integer,${user.id}::uuid,${input.reason.trim()}) AS revision`;return {ok:true,revision:row.revision};}
 catch(error){if(error.code==='40001')throw new HttpError(409,'Control changed or is already in that state. Refresh before retrying.');if(error.code==='22023')throw new HttpError(400,'Invalid control change.');throw error;}
}
