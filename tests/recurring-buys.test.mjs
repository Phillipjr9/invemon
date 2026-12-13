import {test,after,mock} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const pg=new PGlite();after(()=>pg.close());
for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL(`../db/${file}`,import.meta.url),'utf8'));
const sql=(parts,...values)=>pg.query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values).then(r=>r.rows);
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});process.env.DATABASE_URL='postgresql://test';process.env.APP_ORIGIN='https://invemon.example';process.env.NODE_ENV='production';process.env.INTERNAL_TRADING_ENABLED='true';process.env.CRON_SECRET='c'.repeat(40);
const {default:handler}=await import('../server/routes/recurring-buys.mjs');const {default:worker}=await import('../server/routes/recurring-buys-worker.mjs');const {hashPassword}=await import('../server/core.mjs');
const user=randomUUID(),other=randomUUID(),account=randomUUID(),usdPool=randomUUID(),btcPool=randomUUID(),usdCustody=randomUUID(),btcCustody=randomUUID(),pair=randomUUID(),token='e'.repeat(64),password='Recurring plan test only!';
await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,'recurring@example.invalid',$2,now(),'test-secret'),($3,'recurring-other@example.invalid',$2,now(),'test-secret')",[user,await hashPassword(password),other]);
const {legalAcceptanceQueries}=await import('../server/legal.mjs');for(const statement of legalAcceptanceQueries(sql,user))await statement;
await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(token).digest('hex'),user]);
await pg.exec("INSERT INTO ledger_assets VALUES('USD:BANK',2),('BTC:BITCOIN',8)");
await pg.query("INSERT INTO ledger_accounts VALUES($1,'USD:BANK','customer_liability',$2),($3,'USD:BANK','clearing',NULL),($4,'BTC:BITCOIN','clearing',NULL),($5,'USD:BANK','custody',NULL),($6,'BTC:BITCOIN','custody',NULL)",[account,user,usdPool,btcPool,usdCustody,btcCustody]);
await pg.query('INSERT INTO dealer_inventory_accounts VALUES($1),($2)',[usdPool,btcPool]);await pg.exec("INSERT INTO dealer_assets VALUES('USD:BANK','cash'),('BTC:BITCOIN','crypto')");
await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),'recurring-customer-funds','recurring-test-customer',JSON.stringify([{accountId:account,asset:'USD:BANK',units:'-100000'},{accountId:usdCustody,asset:'USD:BANK',units:'100000'}])]);
await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),'recurring-dealer-inventory','recurring-test-inventory',JSON.stringify([{accountId:btcPool,asset:'BTC:BITCOIN',units:'-1000000'},{accountId:btcCustody,asset:'BTC:BITCOIN',units:'1000000'}])]);
await pg.query("INSERT INTO dealer_pairs VALUES($1,'USD:BANK','BTC:BITCOIN',$2,$3,1,10,100,1,10000,now()+interval '1 day',true)",[pair,usdPool,btcPool]);
let count=0;async function call(target,data,auth=token){let status=200,result;const req={method:data?'POST':'GET',url:`/api/${target}`,body:data,headers:{cookie:auth?`__Host-invemon-session=${auth}`:'',origin:'https://invemon.example','content-type':'application/json','x-forwarded-for':`192.0.2.${++count}`}};const res={setHeader(){},status(n){status=n;return this;},json(v){result=v;return this;}};await (target==='recurring-buys'?handler:worker)(req,res);return{status,body:result};}
function workerCall(auth='Bearer '+(process.env.CRON_SECRET||'')){let status=200,result;return worker({method:'GET',headers:{authorization:auth}},{setHeader(){},status(n){status=n;return this;},json(v){result=v;return this;}}).then(()=>({status,body:result}));}

test('plans require a confirmed quote, MFA/password and explicit authorization; first buy and plan are atomic',async()=>{
 assert.equal((await call('recurring-buys')).body.enabled,true);
 const quote=await call('recurring-buys',{action:'quote',pairId:pair,amount:'1.00'});assert.equal(quote.status,201);assert.equal(quote.body.quote.source_units,'100');
 const bad=await call('recurring-buys',{action:'activate',planId:randomUUID(),quoteId:quote.body.quote.id,cadence:'monthly',currentPassword:'wrong'});assert.equal(bad.status,401);
 assert.equal((await pg.query('SELECT count(*) FROM recurring_buy_plans')).rows[0].count,0);
 const planId=randomUUID(),activated=await call('recurring-buys',{action:'activate',planId,quoteId:quote.body.quote.id,cadence:'weekly',currentPassword:password});
 assert.equal(activated.status,200);assert.equal(activated.body.firstPurchaseSettled,true);
 const [plan]=(await pg.query('SELECT * FROM recurring_buy_plans WHERE id=$1',[planId])).rows;assert.equal(plan.state,'active');assert.equal(plan.monthly_cap_units,'50000');assert.equal(plan.monthly_spent_units,'101');assert.equal((await pg.query('SELECT count(*) FROM dealer_trades')).rows[0].count,1);
 const replay=await call('recurring-buys',{action:'activate',planId,quoteId:quote.body.quote.id,cadence:'weekly',currentPassword:password});assert.equal(replay.status,200);assert.equal((await pg.query('SELECT count(*) FROM recurring_buy_plans')).rows[0].count,1);
});
test('scheduled worker authenticates, settles due plan once, records event and skips missed periods',async()=>{
 assert.equal((await workerCall('Bearer bad')).status,401);
 const [plan]=(await pg.query("SELECT id FROM recurring_buy_plans WHERE state='active'")).rows;
 await pg.query("UPDATE recurring_buy_plans SET next_run_at=now()-interval '2 months' WHERE id=$1",[plan.id]);
 const result=await workerCall();assert.equal(result.status,200);assert.equal(result.body.processed,1);assert.equal(result.body.results[0].outcome,'executed');
 assert.equal((await pg.query('SELECT count(*) FROM dealer_trades')).rows[0].count,2);
 const updated=(await pg.query('SELECT next_run_at,monthly_spent_units,failure_count FROM recurring_buy_plans WHERE id=$1',[plan.id])).rows[0];assert.ok(Date.parse(updated.next_run_at)>Date.now());assert.equal(updated.failure_count,0);
 assert.equal((await workerCall()).body.processed,0);
 await pg.query("UPDATE recurring_buy_plans SET next_run_at=now()-interval '1 second' WHERE id=$1",[plan.id]);
 await pg.query("UPDATE incident_controls SET paused=true WHERE feature='internal_trading'");
 const paused=await workerCall();assert.equal(paused.body.results[0].outcome,'paused');assert.equal((await pg.query('SELECT failure_count FROM recurring_buy_plans WHERE id=$1',[plan.id])).rows[0].failure_count,0);
 await pg.query("UPDATE incident_controls SET paused=false WHERE feature='internal_trading'");assert.equal((await workerCall()).body.results[0].outcome,'executed');
});
test('monthly cap skips a run without charging or pausing; cancellation is owner-scoped and password protected',async()=>{
 const [plan]=(await pg.query("SELECT id FROM recurring_buy_plans WHERE state='active'")).rows;
 await pg.query("UPDATE recurring_buy_plans SET next_run_at=now()-interval '1 second',monthly_spent_units=49950,spend_month=date_trunc('month',now() AT TIME ZONE 'UTC')::date WHERE id=$1",[plan.id]);
 const before=(await pg.query('SELECT count(*) FROM dealer_trades')).rows[0].count;
 const ran=await workerCall();assert.equal(ran.body.results[0].outcome,'skipped');assert.equal((await pg.query('SELECT count(*) FROM dealer_trades')).rows[0].count,before);
 assert.equal((await pg.query("SELECT count(*) FROM recurring_buy_events WHERE plan_id=$1 AND event_type='skipped'",[plan.id])).rows[0].count,1);
 assert.equal((await call('recurring-buys',{action:'cancel',planId:plan.id,currentPassword:'bad'})).status,401);
 assert.equal((await call('recurring-buys',{action:'cancel',planId:plan.id,currentPassword:password},'f'.repeat(64))).status,401);
 const cancelled=await call('recurring-buys',{action:'cancel',planId:plan.id,currentPassword:password});assert.equal(cancelled.status,200);assert.equal((await pg.query('SELECT state FROM recurring_buy_plans WHERE id=$1',[plan.id])).rows[0].state,'cancelled');
});
test('only internal USD to crypto pairs and one active plan are permitted',async()=>{
 const quote=await call('recurring-buys',{action:'quote',pairId:pair,amount:'1'});assert.equal(quote.status,201);
 assert.equal((await call('recurring-buys',{action:'activate',planId:randomUUID(),quoteId:quote.body.quote.id,cadence:'yearly',currentPassword:password})).status,400);
 const planId=randomUUID();assert.equal((await call('recurring-buys',{action:'activate',planId,quoteId:quote.body.quote.id,cadence:'monthly',currentPassword:password})).status,200);
 const secondQuote=await call('recurring-buys',{action:'quote',pairId:pair,amount:'1'});assert.equal(secondQuote.status,201);
 assert.equal((await call('recurring-buys',{action:'activate',planId:randomUUID(),quoteId:secondQuote.body.quote.id,cadence:'monthly',currentPassword:password})).status,409);
});
test('worker does not execute when internal trading flag is off',async()=>{process.env.INTERNAL_TRADING_ENABLED='false';assert.deepEqual((await workerCall()).body,{processed:0,results:[],enabled:false});process.env.INTERNAL_TRADING_ENABLED='true';});
test('a policy change pauses the stored mandate before any later debit',async()=>{
 const [plan]=(await pg.query("SELECT id FROM recurring_buy_plans WHERE state='active'")).rows;
 await pg.query("UPDATE recurring_buy_plans SET next_run_at=now()-interval '1 second' WHERE id=$1",[plan.id]);
 const result=await sql`SELECT * FROM run_due_recurring_buys(true,10,'new-policy-version',${'0'.repeat(64)})`;
 assert.equal(result[0].outcome,'paused_policy');assert.equal((await pg.query('SELECT state FROM recurring_buy_plans WHERE id=$1',[plan.id])).rows[0].state,'paused');
 assert.equal((await pg.query("SELECT count(*) FROM recurring_buy_events WHERE plan_id=$1 AND event_type='paused'",[plan.id])).rows[0].count,1);
});
