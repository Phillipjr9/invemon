import {db,headers,guard,session,body,HttpError,fail,rateLimit,checkPassword,randomUUID} from '../core.mjs';
import {requireCurrentPolicy,POLICY_VERSION,POLICY_DIGEST} from '../legal.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export default async function handler(req,res){
 headers(res);
 try{
  guard(req,['GET','POST']);const user=await session(req),sql=db();await rateLimit(req,`recurring-buys-${user.id}`,req.method==='GET'?60:12);
  if(req.method==='GET'){
   const [control]=await sql`SELECT paused FROM incident_controls WHERE feature='internal_trading'`;
   const pairs=await sql`SELECT id,source_asset,target_asset,fee_bps,source_decimals FROM (SELECT p.id,p.source_asset,p.target_asset,p.fee_bps,a.decimals AS source_decimals FROM dealer_pairs p JOIN ledger_assets a ON a.code=p.source_asset JOIN dealer_assets t ON t.code=p.target_asset AND t.kind='crypto' WHERE p.source_asset='USD:BANK' AND p.enabled AND p.valid_until>now()) eligible ORDER BY target_asset`;
   const plans=await sql`SELECT p.id,p.pair_id,p.amount_units::text,p.cadence,p.next_run_at,p.monthly_cap_units::text,CASE WHEN p.spend_month=date_trunc('month',now() AT TIME ZONE 'UTC')::date THEN p.monthly_spent_units::text ELSE '0' END AS monthly_spent_units,p.spend_month,p.state,p.failure_count,p.created_at,p.cancelled_at,p.target_asset FROM recurring_buy_plans p JOIN dealer_pairs d ON d.id=p.pair_id WHERE p.user_id=${user.id} ORDER BY p.created_at DESC LIMIT 20`;
   const events=await sql`SELECT id,plan_id,event_type,quote_id,journal_id,debit_units::text,detail,created_at FROM recurring_buy_events WHERE user_id=${user.id} ORDER BY created_at DESC,id DESC LIMIT 50`;
   const schedulerConfigured=typeof process.env.CRON_SECRET==='string'&&process.env.CRON_SECRET.length>=32&&process.env.VERCEL_ENV!=='preview';
   return res.status(200).json({enabled:process.env.INTERNAL_TRADING_ENABLED==='true'&&schedulerConfigured&&!!control&&!control.paused,schedulerConfigured,incidentPaused:!control||control.paused,pairs,plans,events,monthlyCapUnits:'50000'});
  }
  const input=body(req);if(!['quote','activate','cancel'].includes(input.action))throw new HttpError(400,'Unsupported recurring purchase action.');
  if(input.action==='quote'){
   if(process.env.INTERNAL_TRADING_ENABLED!=='true')throw new HttpError(503,'Internal inventory trading is not enabled.');
   if(!process.env.CRON_SECRET||process.env.CRON_SECRET.length<32||process.env.VERCEL_ENV==='preview')throw new HttpError(503,'Recurring purchase scheduler is not configured for this deployment.');
   const [control]=await sql`SELECT paused FROM incident_controls WHERE feature='internal_trading'`;
   if(!control||control.paused)throw new HttpError(503,'New internal trading is temporarily paused.');
   if(typeof input.pairId!=='string'||!uuid.test(input.pairId))throw new HttpError(400,'Choose a configured internal crypto pair.');
   const rows=await sql`SELECT source_asset,decimals FROM dealer_pairs p JOIN ledger_assets a ON a.code=p.source_asset JOIN dealer_assets t ON t.code=p.target_asset AND t.kind='crypto' WHERE p.id=${input.pairId} AND p.source_asset='USD:BANK' AND p.enabled AND p.valid_until>now()`;
   if(!rows.length)throw new HttpError(400,'Recurring buys require an active USD:BANK-to-crypto inventory pair.');
   let units;try{const {decimalToUnits}=await import('../ledger.mjs');units=decimalToUnits(input.amount,rows[0].decimals);}catch{throw new HttpError(400,'Enter a positive USD amount within currency precision.');}
   const quoteId=randomUUID();await sql`SELECT create_dealer_quote(${quoteId}::uuid,${user.id}::uuid,${input.pairId}::uuid,${units})`;
   const quotes=await sql`SELECT q.id,q.source_asset,q.target_asset,q.source_units::text,q.fee_units::text,q.target_units::text,q.expires_at,a.decimals AS source_decimals,b.decimals AS target_decimals FROM dealer_quotes q JOIN ledger_assets a ON a.code=q.source_asset JOIN ledger_assets b ON b.code=q.target_asset WHERE q.id=${quoteId} AND q.user_id=${user.id}`;
   const quote=quotes[0];if(BigInt(quote.source_units)+BigInt(quote.fee_units)>50000n)throw new HttpError(400,'The first purchase including fees must be no more than the $500 monthly cap.');
   return res.status(201).json({quote});
  }
  if(input.action==='activate'){
   if(typeof input.quoteId!=='string'||!uuid.test(input.quoteId)||typeof input.planId!=='string'||!uuid.test(input.planId)||!['weekly','monthly'].includes(input.cadence))throw new HttpError(400,'Invalid quote, plan or cadence.');
   if(process.env.INTERNAL_TRADING_ENABLED!=='true')throw new HttpError(503,'Internal inventory trading is not enabled.');
   if(!process.env.CRON_SECRET||process.env.CRON_SECRET.length<32||process.env.VERCEL_ENV==='preview')throw new HttpError(503,'Recurring purchase scheduler is not configured for this deployment.');
   await requireCurrentPolicy(sql,user.id);
   if(!user.email_verified_at||!user.mfa_secret||!user.mfa_verified)throw new HttpError(403,'Verified email and an MFA-verified session are required.');
   if(!await checkPassword(input.currentPassword,user.password_hash))throw new HttpError(401,'Confirm your current password.');
   const rows=await sql`SELECT activate_recurring_buy(${input.planId}::uuid,${user.id}::uuid,${input.quoteId}::uuid,${input.cadence},${POLICY_VERSION},${POLICY_DIGEST}) AS journal_id`;
   return res.status(200).json({activated:true,journalId:rows[0].journal_id,firstPurchaseSettled:true,monthlyCapUsd:'500.00'});
  }
  if(typeof input.planId!=='string'||!uuid.test(input.planId))throw new HttpError(400,'Invalid recurring plan ID.');
  if(!user.email_verified_at||!user.mfa_secret||!user.mfa_verified)throw new HttpError(403,'Verified email and an MFA-verified session are required.');
  if(!await checkPassword(input.currentPassword,user.password_hash))throw new HttpError(401,'Confirm your current password.');
  await sql`SELECT cancel_recurring_buy(${input.planId}::uuid,${user.id}::uuid)`;
  return res.status(200).json({cancelled:true});
 }catch(error){
  if(error.code==='P0002')return fail(res,new HttpError(404,'Recurring purchase or quote not found.'));
  if(error.code==='22023')return fail(res,new HttpError(409,error.message||'Recurring purchase could not be activated.'));
  if(error.code==='P0010')return fail(res,new HttpError(503,'New internal trading is temporarily paused.'));
  return fail(res,error);
 }
}
