import {test,mock,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const pg=new PGlite();after(()=>pg.close());
for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL(`../db/${file}`,import.meta.url),'utf8'));
const sql=(parts,...values)=>pg.query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values).then(r=>r.rows);
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test';process.env.APP_ORIGIN='https://invemon.example';process.env.NODE_ENV='production';
const {hashPassword}=await import('../server/core.mjs');const {default:handler}=await import('../server/routes/admin.mjs');
const admin=randomUUID(),customer=randomUUID(),account=randomUUID(),custody=randomUUID(),password='Admin test password only!',token='a'.repeat(64),customerToken='b'.repeat(64);
await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,'admin@example.com',$2,now(),'test-secret'),($3,'customer@example.com',$2,now(),NULL)",[admin,await hashPassword(password),customer]);
for(const [id,t]of [[admin,token],[customer,customerToken]])await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(t).digest('hex'),id]);
let calls=0;
async function call({method='GET',query={},data,auth=token,origin='https://invemon.example',ip=`192.0.2.${++calls}`}={}){let status=200,body;await handler({method,query,body:data,headers:{'x-forwarded-for':ip,cookie:auth?`__Host-invemon-session=${auth}`:'',origin,'content-type':'application/json'}},{setHeader(){},status(n){status=n;return this;},json(v){body=v;return this;}});return{status,body};}
let reservation;
test('admin is deny-by-default and requires configured ID, verified email and MFA',async()=>{
 assert.equal((await call({auth:''})).status,401);assert.equal((await call()).status,403);
 process.env.FUNDING_ADMIN_IDS=admin;process.env.SUPER_ADMIN_IDS=admin;assert.equal((await call({auth:customerToken})).status,403);
 await pg.query('UPDATE app_sessions SET mfa_verified=false WHERE user_id=$1',[admin]);assert.equal((await call()).status,401);
 await pg.query('UPDATE app_sessions SET mfa_verified=true WHERE user_id=$1',[admin]);
 await pg.query('UPDATE app_users SET email_verified_at=NULL WHERE id=$1',[admin]);assert.equal((await call()).status,403);
 await pg.query('UPDATE app_users SET email_verified_at=now() WHERE id=$1',[admin]);assert.deepEqual((await call()).body.requests,[]);
});
test('background reads have a separate bounded rate limit from sensitive writes',async()=>{
 const ip='192.0.2.240';
 for(let i=0;i<25;i++)assert.equal((await call({ip})).status,200);
 assert.equal((await call({ip,method:'POST',data:{action:'invalid'}})).status,400,'read traffic must not block a write');
 const readKey=createHash('sha256').update(`admin-read-${admin}:${ip}`).digest('hex');
 await pg.query('UPDATE app_rate_limits SET hits=480 WHERE key=$1',[readKey]);
 assert.equal((await call({ip})).status,429,'reads remain rate limited');
 assert.equal((await call({ip,method:'POST',data:{action:'invalid'}})).status,400);
 for(let i=0;i<18;i++)assert.equal((await call({ip,method:'POST',data:{action:'invalid'}})).status,400);
 assert.equal((await call({ip,method:'POST',data:{action:'invalid'}})).status,429,'writes retain the existing strict limit');
});
test('queue and customer views return exact balances without authentication secrets',async()=>{
 await pg.exec("INSERT INTO ledger_assets VALUES('USD:BANK',2)");await pg.query("INSERT INTO ledger_accounts VALUES($1,'USD:BANK','customer_liability',$2),($3,'USD:BANK','custody',NULL)",[account,customer,custody]);
 await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),'test-credit','test-only',JSON.stringify([{accountId:account,asset:'USD:BANK',units:'-10000'},{accountId:custody,asset:'USD:BANK',units:'10000'}])]);
 reservation=randomUUID();await pg.query('SELECT reserve_customer_funds($1,$2,$3,$4,$5,$6,$7)',[reservation,customer,account,'USD:BANK','2500','withdrawal','admin-test']);
 const result=await call();assert.equal(result.status,200);assert.equal(result.body.requests[0].units,'2500');assert.equal(result.body.requests[0].revision,0);
 const found=await call({query:{view:'customers',search:'customer@'}});assert.equal(found.body.customers[0].id,customer);
 for(const key of ['password_hash','mfa_secret','token_hash'])assert.equal(JSON.stringify(found.body).includes(key),false);
 const detail=await call({query:{view:'account',id:customer}});assert.equal(detail.status,200);assert.equal(detail.body.balances[0].available_units,'7500');
 assert.equal((await call({query:{view:'account',id:randomUUID()}})).status,404);
 assert.equal((await call({query:{view:'customers',search:'%'}})).status,400);
});
const review=(revision,decision,extra={})=>call({method:'POST',data:{action:'review',id:reservation,revision,decision,note:'Reviewed test-only reservation',currentPassword:password,...extra}});
test('writes enforce origin, validation and no customer role escalation',async()=>{
 assert.equal((await call({method:'POST',origin:'https://evil.example',data:{}})).status,403);
 assert.equal((await review(0,'paid')).status,400);assert.equal((await review(0,'approved',{note:''})).status,400);
 assert.equal((await call({method:'POST',auth:customerToken,data:{action:'review',role:'admin'}})).status,403);
 assert.equal((await call()).body.requests[0].revision,0);
});
test('authenticated Super Admin reviews need no second password prompt and keep funds held',async()=>{
 assert.equal((await review(0,'reviewing',{currentPassword:undefined})).status,200);const approved=await review(1,'approved');assert.equal(approved.status,200);assert.equal(approved.body.payoutInitiated,false);
 const balance=(await pg.query('SELECT * FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0];assert.equal(balance.reserved_units,'2500');assert.equal(balance.total_units,'10000');
 assert.equal((await pg.query('SELECT count(*) FROM ledger_journals')).rows[0].count,1);
 assert.equal((await review(1,'rejected')).status,409);
 const history=await call({query:{view:'history',id:reservation}});assert.equal(history.body.events.length,2);assert.equal(history.body.events[0].decision,'approved');
});
test('rejection atomically releases funds; stale retries and terminal transitions fail',async()=>{
 const result=await review(2,'rejected');assert.equal(result.status,200);
 const balance=(await pg.query('SELECT * FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0];assert.equal(balance.reserved_units,'0');assert.equal(balance.total_units,'10000');
 assert.equal((await review(2,'rejected')).status,409);assert.equal((await review(3,'approved')).status,409);
 assert.equal((await pg.query('SELECT count(*) FROM admin_review_events')).rows[0].count,3);
 assert.equal((await pg.query("SELECT count(*) FROM security_events WHERE action LIKE 'admin.withdrawal.%'")).rows[0].count,3);
 for(const command of ['DELETE FROM admin_review_events','UPDATE admin_review_events SET note=\'rewrite\'','TRUNCATE admin_review_events'])await assert.rejects(pg.exec(command),/immutable/);
});
test('missing requests cannot be reviewed and unsupported admin operations are rejected',async()=>{
 assert.equal((await review(0,'approved',{id:randomUUID()})).status,404);
 assert.equal((await call({method:'POST',data:{action:'set-balance'}})).status,400);
 assert.equal((await call({query:{view:'secrets'}})).status,400);
});
test('failed audit insertion rolls back the rejection and fund release together',async()=>{
 const id=randomUUID();await pg.query('SELECT reserve_customer_funds($1,$2,$3,$4,$5,$6,$7)',[id,customer,account,'USD:BANK','1000','withdrawal','atomic-reject']);
 await assert.rejects(pg.query('SELECT admin_review_withdrawal($1,$2,$3,0,$4,$5)',[randomUUID(),id,randomUUID(),'rejected','Invalid actor must roll back release']));
 const state=(await pg.query('SELECT state FROM fund_reservation_states WHERE id=$1',[id])).rows[0].state;assert.equal(state,'held');
 assert.equal((await pg.query('SELECT count(*) FROM admin_review_events WHERE reservation_id=$1',[id])).rows[0].count,0);
});
test('order holds and already-released withdrawals cannot be reviewed',async()=>{
 const order=randomUUID(),released=randomUUID();
 for(const [id,purpose,key]of [[order,'order','not-withdrawal'],[released,'withdrawal','already-released']])await pg.query('SELECT reserve_customer_funds($1,$2,$3,$4,$5,$6,$7)',[id,customer,account,'USD:BANK','100',purpose,key]);
 await pg.query('SELECT release_customer_funds($1,$2,$3)',[customer,released,'Customer cancelled']);
 assert.equal((await review(0,'approved',{id:order})).status,404);assert.equal((await review(0,'approved',{id:released})).status,409);
});

let dealerInventory,cryptoInventory,policy;
const dealerCall=(operation,config,extra={})=>call({method:'POST',data:{action:'inventory',operation,config,note:'Reviewed internal policy test only',currentPassword:password,...extra}});
test('inventory controls require finance authorization and origin, not a second password; default view is honest empty',async()=>{
 const view=await call({query:{view:'inventory'}});assert.equal(view.status,200);assert.deepEqual(view.body.inventories,[]);assert.equal(view.body.fundingEnabled,false);
 assert.equal((await call({query:{view:'inventory'},auth:customerToken})).status,403);
 assert.equal((await dealerCall('inventory.register',{asset:'USD:BANK'})).status,409,'asset is not registered yet');
 assert.equal((await call({method:'POST',origin:'https://evil.example',data:{action:'inventory'}})).status,403);
 assert.equal((await dealerCall('set-balance',{})).status,400);
});
test('registering approved inventory and recording evidence never credits money',async()=>{
 await pg.exec("INSERT INTO ledger_assets VALUES('BTC:BITCOIN',8);INSERT INTO dealer_assets VALUES('USD:BANK','cash'),('BTC:BITCOIN','crypto')");
 const before=(await pg.query('SELECT count(*) FROM ledger_journals')).rows[0].count;
 assert.equal((await dealerCall('inventory.register',{asset:'STOCK:FAKE'})).status,409);
 const usd=await dealerCall('inventory.register',{asset:'USD:BANK'});assert.equal(usd.status,200);dealerInventory=usd.body.id;
 const btc=await dealerCall('inventory.register',{asset:'BTC:BITCOIN'});assert.equal(btc.status,200);cryptoInventory=btc.body.id;
 assert.equal((await dealerCall('inventory.evidence',{reference:'internal-reconciliation-ticket-001'},{id:cryptoInventory})).status,200);
 assert.equal((await pg.query('SELECT count(*) FROM ledger_journals')).rows[0].count,before);
 const view=(await call({query:{view:'inventory'}})).body;assert.ok(view.inventories.every(i=>i.units==='0'));assert.equal(view.events[0].after_state.verified,false);assert.equal(view.events[0].after_state.creditPosted,false);
});
const policyConfig=()=>({sourceAsset:'USD:BANK',targetAsset:'BTC:BITCOIN',sourceInventory:dealerInventory,targetInventory:cryptoInventory,numerator:'1',denominator:'10',feeBps:100,minUnits:'1',maxUnits:'10000',validUntil:new Date(Date.now()+3600000).toISOString(),enabled:true});
test('pricing changes audit before/after, reject stale revisions and preserve mappings',async()=>{
 policy=randomUUID();const config=policyConfig();
 assert.equal((await dealerCall('pair.save',config,{id:policy,revision:0})).status,200);
 assert.equal((await dealerCall('pair.save',{...config,enabled:false},{id:policy,revision:1})).status,200);
 assert.equal((await dealerCall('pair.save',config,{id:policy,revision:1})).status,409);
 assert.equal((await dealerCall('pair.save',{...config,sourceInventory:cryptoInventory},{id:policy,revision:2})).status,409);
 const view=(await call({query:{view:'inventory'}})).body;assert.equal(view.pairs[0].revision,2);assert.equal(view.pairs[0].enabled,false);assert.equal(view.events[0].before_state.enabled,true);assert.equal(view.events[0].after_state.enabled,false);
});
test('invalid rates, fees, limits, expiries, missing audit notes and existing pairs are rejected',async()=>{
 const config=policyConfig();
 for(const patch of [{numerator:'0'},{numerator:'1.1'},{feeBps:1001},{minUnits:'10001'},{validUntil:'not-a-date'}])assert.equal((await dealerCall('pair.save',{...config,...patch},{id:policy,revision:2})).status,400);
 assert.equal((await dealerCall('pair.save',{...config,validUntil:new Date(Date.now()+8*86400000).toISOString()},{id:policy,revision:2})).status,409);
 assert.equal((await dealerCall('pair.save',config,{id:policy,revision:2,note:' '})).status,400);
 assert.equal((await dealerCall('pair.save',config,{id:randomUUID(),revision:0})).status,409);
 assert.equal((await dealerCall('inventory.evidence',{reference:''},{id:cryptoInventory})).status,400);
 for(const stmt of ['DELETE FROM dealer_admin_events','TRUNCATE dealer_admin_events',"UPDATE dealer_admin_events SET note='rewrite'"])await assert.rejects(pg.exec(stmt),/immutable/);
});
test('audit failure rolls back inventory configuration',async()=>{
 await pg.exec("CREATE FUNCTION fail_dealer_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test audit failure'; END; $$;CREATE TRIGGER test_dealer_audit BEFORE INSERT ON dealer_admin_events FOR EACH ROW EXECUTE FUNCTION fail_dealer_audit()");
 assert.equal((await dealerCall('pair.save',{...policyConfig(),feeBps:300},{id:policy,revision:2})).status,500);
 await pg.exec('DROP TRIGGER test_dealer_audit ON dealer_admin_events');
 const row=(await pg.query('SELECT revision,fee_bps FROM dealer_pairs WHERE id=$1',[policy])).rows[0];assert.equal(row.revision,2);assert.equal(row.fee_bps,100);
});
test('admin pair pause blocks acceptance of a previously issued customer quote',async()=>{
 const config=policyConfig();
 assert.equal((await dealerCall('pair.save',config,{id:policy,revision:2})).status,200);
 const quoteId=randomUUID();await pg.query('SELECT create_dealer_quote($1,$2,$3,$4)',[quoteId,customer,policy,'100']);
 assert.equal((await dealerCall('pair.save',{...config,enabled:false},{id:policy,revision:3})).status,200);
 await assert.rejects(pg.query('SELECT accept_dealer_quote($1,$2)',[quoteId,customer]),/expired or pair disabled/);
 assert.equal((await pg.query('SELECT count(*) FROM dealer_trades')).rows[0].count,0);
});

test('ordinary admin can read but cannot change inventory or self-escalate',async()=>{
 const saved=process.env.SUPER_ADMIN_IDS;delete process.env.SUPER_ADMIN_IDS;
 try{
  const queue=await call();assert.equal(queue.status,200);assert.equal(queue.body.role,'admin');
  assert.equal((await call({method:'POST',data:{action:'inventory',operation:'inventory.register',role:'super_admin'}})).status,400);
 }finally{process.env.SUPER_ADMIN_IDS=saved;}
});
test('deposit monitor is restricted, production-only, read-only and flags missing credits',async()=>{
 assert.equal((await call({auth:customerToken,query:{view:'deposits'}})).status,403);
 const production=randomUUID(),sandbox=randomUUID();
 await pg.query("INSERT INTO funding_requests(id,user_id,environment,amount_usd,provider_status) VALUES($1,$3,'production',10.25,'finished'),($2,$3,'sandbox',1.00,'finished')",[production,sandbox,customer]);
 const result=await call({query:{view:'deposits'}});assert.equal(result.status,200);assert.equal(result.body.readOnly,true);
 assert.equal(result.body.deposits.length,1);assert.equal(result.body.deposits[0].id,production);assert.equal(result.body.deposits[0].attention,'settled_without_credit');assert.equal(result.body.deposits[0].credited_journal_id,null);
 assert.equal((await pg.query('SELECT credited_journal_id FROM funding_requests WHERE id=$1',[production])).rows[0].credited_journal_id,null);
});
test('analytics is restricted and aggregates real production requests without sandbox records',async()=>{
 assert.equal((await call({auth:customerToken,query:{view:'analytics'}})).status,403);
 const result=await call({query:{view:'analytics'}});assert.equal(result.status,200);assert.equal(result.body.timezone,'UTC');assert.equal(result.body.days,30);
 const deposits=result.body.rows.filter(r=>r.series==='deposits');assert.equal(deposits.reduce((n,r)=>n+r.count,0),1);
 assert.deepEqual(result.body.rows.filter(r=>r.series==='trades'),[]);
});
test('customer operations shows only selected real customer records and no secrets',async()=>{
 const result=await call({query:{view:'customer-workspace',id:customer}});
 assert.equal(result.status,200);assert.equal(result.body.customer.id,customer);assert.equal(result.body.payments.length,1);
 assert.equal(result.body.payments[0].credited_journal_id,null);assert.deepEqual(result.body.trades,[]);
 assert.equal(result.body.readOnlyCustomerView,true);assert.equal(result.body.adjustmentsEnabled,false);
 for(const key of ['password_hash','mfa_secret','token_hash','invoice_url'])assert.equal(JSON.stringify(result.body).includes(key),false);
 assert.equal((await call({query:{view:'customer-workspace',id:'bad'}})).status,400);
 assert.equal((await call({query:{view:'customer-workspace',id:randomUUID()}})).status,404);
 assert.equal((await call({auth:customerToken,query:{view:'customer-workspace',id:customer}})).status,403);
});
let adjustmentId=randomUUID();
const adjustment=(extra={})=>call({method:'POST',data:{action:'balance-adjustment',id:adjustmentId,customerId:customer,asset:'USD:BANK',direction:'credit',amount:'5.00',expectedUnits:'10000',reason:'Reviewed accounting correction test',evidenceRef:'correction-test-001',acknowledged:true,currentPassword:password,...extra}});
test('real adjustments are fail closed and Super Admin only',async()=>{
 assert.equal((await adjustment()).status,503);process.env.ADMIN_BALANCE_ADJUSTMENTS_ENABLED='true';
 process.env.SUPER_ADMIN_IDS='';assert.equal((await adjustment()).status,404);process.env.SUPER_ADMIN_IDS=admin;
 assert.equal((await adjustment({acknowledged:false})).status,400);
 assert.equal((await adjustment({amount:'1.001'})).status,400);
 assert.equal((await adjustment({amount:'0'})).status,400);
 assert.equal((await adjustment({reason:'short'})).status,400);
 assert.equal((await adjustment({customerId:'bad'})).status,400);
});
test('adjustments are exact, balanced, immutable and idempotent without modifying payments',async()=>{
 const paymentsBefore=(await pg.query('SELECT * FROM funding_requests ORDER BY id')).rows;
 const first=await adjustment();assert.equal(first.status,200);assert.equal(first.body.providerPaymentChanged,false);
 const retry=await adjustment();assert.equal(retry.status,200);assert.equal(retry.body.journalId,first.body.journalId);
 assert.equal((await pg.query('SELECT total_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0].total_units,'10500');
 assert.equal((await pg.query('SELECT count(*) FROM admin_balance_adjustments')).rows[0].count,1);
 const emails=(await pg.query("SELECT payload FROM email_outbox WHERE user_id=$1 AND type='admin_balance_adjusted'",[customer])).rows;
 assert.equal(emails.length,1,'idempotent adjustment queues exactly one Admin notice');
 assert.deepEqual(Object.keys(emails[0].payload).sort(),['occurredAt','reference']);
 const activity=(await pg.query('SELECT title,description FROM customer_activity_events WHERE id=$1',['journal:'+first.body.journalId])).rows[0];
 assert.equal(activity.title,'Manual balance update');assert.match(activity.description,/not a provider-confirmed/);
 const {readLedgerActivity}=await import('../server/ledger-read.mjs');
 assert.equal((await readLedgerActivity(sql,customer)).entries.find(e=>e.id===first.body.journalId).admin,true);

 assert.equal((await pg.query('SELECT sum(units) AS total FROM ledger_entries WHERE journal_id=$1',[first.body.journalId])).rows[0].total,'0');
 assert.equal((await adjustment({amount:'6.00'})).status,409);
 assert.equal((await adjustment({id:randomUUID(),expectedUnits:'10500'})).status,409,'same evidence cannot credit twice');
 assert.deepEqual((await pg.query('SELECT * FROM funding_requests ORDER BY id')).rows,paymentsBefore);
 for(const command of ['DELETE FROM admin_balance_adjustments','UPDATE admin_balance_adjustments SET reason=\'rewritten\'','TRUNCATE admin_balance_adjustments'])await assert.rejects(pg.exec(command),/immutable/);
});
test('stale adjustments and debits into reserved funds roll back atomically',async()=>{
 assert.equal((await adjustment({id:randomUUID(),evidenceRef:'stale-reference'})).status,409);
 const reservedBefore=BigInt((await pg.query('SELECT reserved_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0].reserved_units);
 const held=randomUUID();await pg.query('SELECT reserve_customer_funds($1,$2,$3,$4,$5,$6,$7)',[held,customer,account,'USD:BANK','1000','withdrawal','adjustment-reservation']);
 const rejected=await adjustment({id:randomUUID(),direction:'debit',amount:'100.00',expectedUnits:'10500',evidenceRef:'insufficient-reference'});assert.equal(rejected.status,409);
 assert.equal((await pg.query('SELECT count(*) FROM admin_balance_adjustments')).rows[0].count,1);
 const debit=await adjustment({id:randomUUID(),direction:'debit',amount:'5.00',expectedUnits:'10500',evidenceRef:'debit-reference'});assert.equal(debit.status,200);
 const b=(await pg.query('SELECT * FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0];assert.equal(b.total_units,'10000');assert.equal(b.reserved_units,(reservedBefore+1000n).toString());assert.equal(b.available_units,(9000n-reservedBefore).toString());
});
test('new customer liability accounts are created only for registered assets, with audited history',async()=>{
 const newCustomer=randomUUID();await pg.query("INSERT INTO app_users(id,email,password_hash) VALUES($1,'new-adjust@example.invalid','unused')",[newCustomer]);
 const credit=await adjustment({id:randomUUID(),customerId:newCustomer,expectedUnits:'0',evidenceRef:'new-customer-correction'});assert.equal(credit.status,200);
 const view=await call({query:{view:'customer-workspace',id:newCustomer}});assert.equal(view.status,200);assert.equal(view.body.balances[0].total_units,'500');assert.equal(view.body.adjustments.length,1);assert.deepEqual(view.body.payments,[]);
 assert.equal((await adjustment({id:randomUUID(),asset:'FAKE:NETWORK',expectedUnits:'0',evidenceRef:'bad-asset-reference'})).status,400);
 delete process.env.ADMIN_BALANCE_ADJUSTMENTS_ENABLED;
});
test('admin email template previews autofill recipient details but only mark secure invitations sendable',async()=>{
 process.env.SUPER_ADMIN_IDS=admin;process.env.APP_ORIGIN='https://invemon.example';
 const invite=await call({method:'POST',data:{action:'email-template-preview',type:'invite_setup',name:'Preview Recipient',email:'preview@example.invalid'}});
 assert.equal(invite.status,200);assert.equal(invite.body.email,'preview@example.invalid');assert.equal(invite.body.name,'Preview Recipient');assert.equal(invite.body.previewOnly,true);assert.equal(invite.body.sendingAllowed,true);assert.match(invite.body.subject,/invited/i);assert.match(invite.body.html,/Welcome to Invenmon/);assert.match(invite.body.html,/token=/);
 const event=await call({method:'POST',data:{action:'email-template-preview',type:'withdrawal_completed',name:'Preview Recipient',email:'preview@example.invalid'}});
 assert.equal(event.status,200);assert.equal(event.body.previewOnly,true);assert.equal(event.body.sendingAllowed,false);
 assert.equal((await call({method:'POST',data:{action:'email-template-preview',type:'made_up',name:'Preview Recipient',email:'preview@example.invalid'}})).status,400);
 assert.equal((await call({method:'POST',auth:customerToken,data:{action:'email-template-preview',type:'invite_setup',name:'Preview Recipient',email:'preview@example.invalid'}})).status,403);
});
const staffOperation=(operation,extra={})=>call({method:'POST',data:{action:'staff-management',sendEmail:true,operation,requestId:randomUUID(),role:'customer',active:true,permissions:[],revision:0,reason:'Approved manual account management',currentPassword:password,...extra}});
let invited,grantRevision=0;
test('staff grants are Super Admin only and invitations fail closed without email delivery',async()=>{
 process.env.SUPER_ADMIN_IDS='';assert.equal((await call({query:{view:'staff'}})).status,200);assert.equal((await staffOperation('staff.set')).status,403);process.env.SUPER_ADMIN_IDS=admin;
 assert.equal((await staffOperation('user.create',{name:'Invited Person',email:'invited@example.invalid'})).status,503);
 assert.equal((await staffOperation('staff.set',{userId:admin})).status,403);
 assert.equal((await staffOperation('staff.set',{userId:customer,role:'super_admin'})).status,400);
 assert.equal((await staffOperation('staff.set',{userId:customer,role:'admin',permissions:['balance-edit']})).status,400);
});
test('manual invitations create no money, legal acceptance, email verification or customer sessions',async()=>{
 const originalFetch=globalThis.fetch, sent=[];globalThis.fetch=async(url,options)=>{sent.push(JSON.parse(options.body));return {ok:true,json:async()=>({id:'test-mail'})};};
 process.env.RESEND_API_KEY='test-only';process.env.EMAIL_FROM='test@example.invalid';
 try{
  const requestId=randomUUID();const payload={requestId,name:'Invited Person',email:'invited@example.invalid',role:'admin',permissions:['customers']};
  const result=await staffOperation('user.create',payload);assert.equal(result.status,200);assert.equal(result.body.id,requestId);assert.equal(result.body.customerFundsChanged,false);assert.equal(result.body.emailStatus,'requested');invited=requestId;
  const invite=sent.find(m=>m.subject==='You are invited to set up your Invenmon account'),verify=sent.find(m=>m.subject==='Verify your Invenmon email');assert.ok(invite&&verify);assert.deepEqual(invite.to,['invited@example.invalid']);assert.match(invite.text,/#reset\?token=[a-f0-9]{64}/);assert.match(verify.text,/#verify\?token=[a-f0-9]{64}/);assert.equal(JSON.stringify(invite).includes(password),false);
  assert.equal((await staffOperation('user.create',payload)).status,200,'same request does not duplicate account');
  assert.equal((await staffOperation('user.create',{...payload,email:'changed@example.invalid'})).status,409);
  const u=(await pg.query('SELECT * FROM app_users WHERE id=$1',[invited])).rows[0];assert.equal(u.email_verified_at,null);assert.equal(u.mfa_secret,null);assert.equal(u.profile.name,'Invited Person');
  assert.equal((await pg.query('SELECT count(*) FROM ledger_accounts WHERE user_id=$1',[invited])).rows[0].count,0);
  assert.equal((await pg.query('SELECT count(*) FROM account_legal_acceptances WHERE user_id=$1',[invited])).rows[0].count,0);
  assert.equal((await pg.query('SELECT count(*) FROM app_sessions WHERE user_id=$1',[invited])).rows[0].count,0);
  assert.equal((await pg.query('SELECT count(*) FROM account_action_tokens WHERE user_id=$1',[invited])).rows[0].count,2);
  assert.equal((await staffOperation('user.create',{name:'Duplicate Account',email:'invited@example.invalid'})).status,409);
  const list=await call({query:{view:'staff',search:'invited@'}});assert.equal(list.status,200);assert.equal(list.body.users.length,1);assert.deepEqual(list.body.users[0].permissions,['customers']);grantRevision=list.body.users[0].revision;
  for(const secret of ['password_hash','mfa_secret','token_hash'])assert.equal(JSON.stringify(list.body).includes(secret),false);
 }finally{globalThis.fetch=originalFetch;delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;}
});
test('limited staff permissions are enforced on every API and revocation deletes sessions',async()=>{
 const staffToken='d'.repeat(64);await pg.query("UPDATE app_users SET email_verified_at=now(),mfa_secret='staff-test' WHERE id=$1",[invited]);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(staffToken).digest('hex'),invited]);
 assert.equal((await call({auth:staffToken,query:{view:'customers',search:'customer@'}})).status,200);
 for(const view of ['analytics','deposits','orders','inventory','history'])assert.equal((await call({auth:staffToken,query:{view,id:reservation}})).status,403,view);
 assert.deepEqual((await call({auth:staffToken})).body.requests,[]);
 assert.equal((await call({method:'POST',auth:staffToken,data:{action:'review'}})).status,403);
 assert.equal((await call({method:'POST',auth:staffToken,data:{action:'staff-management'}})).status,403);
 await pg.query('UPDATE app_sessions SET mfa_verified=false WHERE user_id=$1',[invited]);assert.equal((await call({auth:staffToken,query:{view:'customers',search:'customer@'}})).status,401);await pg.query('UPDATE app_sessions SET mfa_verified=true WHERE user_id=$1',[invited]);
 const id=randomUUID(),data={requestId:id,userId:invited,role:'admin',active:false,permissions:['customers'],revision:grantRevision};
 assert.equal((await staffOperation('staff.set',data)).status,200);assert.equal((await staffOperation('staff.set',data)).status,200);
 assert.equal((await pg.query("SELECT count(*) FROM email_outbox WHERE event_key=$1",['admin-event:admin_access_changed:'+id])).rows[0].count,1);
 assert.equal((await pg.query('SELECT title FROM customer_activity_events WHERE id=$1',['admin:'+id])).rows[0].title,'Account access updated');

 assert.equal((await call({auth:staffToken})).status,401);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(staffToken).digest('hex'),invited]);
 process.env.FUNDING_ADMIN_IDS=admin+','+invited;assert.equal((await call({auth:staffToken})).status,403,'database revocation overrides legacy environment admin');process.env.FUNDING_ADMIN_IDS=admin;
 assert.equal((await staffOperation('staff.set',{...data,requestId:randomUUID(),active:true})).status,409,'stale revision rejected');
 const changed=await staffOperation('staff.set',{userId:invited,role:'admin',active:true,permissions:['analytics'],revision:grantRevision+1});assert.equal(changed.status,200);
 assert.equal((await pg.query('SELECT count(*) FROM app_sessions WHERE user_id=$1',[invited])).rows[0].count,0);
 for(const command of ['DELETE FROM staff_management_events','UPDATE staff_management_events SET action=\'rewrite\'','TRUNCATE staff_management_events'])await assert.rejects(pg.exec(command),/immutable/);
});

test('staff setup reports provider rejection without rolling back the saved account',async()=>{
 const originalFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:false});process.env.RESEND_API_KEY='test-only';process.env.EMAIL_FROM='test@example.invalid';
 try{const result=await staffOperation('setup.send',{userId:customer});assert.equal(result.status,200);assert.equal(result.body.saved,true);assert.equal(result.body.emailStatus,'retry_required');}
 finally{globalThis.fetch=originalFetch;delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;}
});

test('Admin notification failure rolls back manual money changes and staff events',async()=>{
 const before=(await pg.query('SELECT total_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0].total_units;
 await pg.exec("CREATE FUNCTION fail_admin_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type LIKE 'admin_%' THEN RAISE EXCEPTION 'notice unavailable'; END IF; RETURN NEW; END; $$; CREATE TRIGGER fail_admin_notice BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION fail_admin_notice();");
 const id=randomUUID();
 try{
  await assert.rejects(pg.query('SELECT admin_adjust_customer_balance($1,$2,$3,$4,$5,$6,$7,$8)',[id,admin,customer,'USD:BANK','500',before,'Rollback notification test','rollback-notice-reference']),/notice unavailable/);
  assert.equal((await pg.query('SELECT total_units FROM ledger_spendable_balances WHERE id=$1',[account])).rows[0].total_units,before);
  assert.equal((await pg.query('SELECT count(*) FROM admin_balance_adjustments WHERE id=$1',[id])).rows[0].count,0);
  const request=randomUUID();await assert.rejects(pg.query('SELECT admin_manage_staff($1,$2,$3,$4,$5,$6)',[request,admin,customer,'setup.send',JSON.stringify({reason:'Rollback notification test'}),'']),/notice unavailable/);
  assert.equal((await pg.query('SELECT count(*) FROM staff_management_events WHERE id=$1',[request])).rows[0].count,0);
 }finally{await pg.exec('DROP TRIGGER fail_admin_notice ON email_outbox; DROP FUNCTION fail_admin_notice();');}
});

test('Super Admin operations views require Super Admin, verified email and MFA',async()=>{
 process.env.SUPER_ADMIN_IDS='';process.env.FUNDING_ADMIN_IDS=admin;
 for(const view of ['operations','directory','deliveries','audit']){
  assert.equal((await call({query:{view}})).status,403,view);
  assert.equal((await call({query:{view},auth:customerToken})).status,403,view);
 }
 assert.equal((await call({method:'POST',data:{action:'dispatch-due-emails',acknowledged:true,currentPassword:password}})).status,403);
 process.env.SUPER_ADMIN_IDS=admin;
 await pg.query('UPDATE app_sessions SET mfa_verified=false WHERE user_id=$1',[admin]);
 assert.equal((await call({query:{view:'operations'}})).status,401);
 await pg.query('UPDATE app_sessions SET mfa_verified=true WHERE user_id=$1',[admin]);
});
test('system status, delivery monitor and consolidated audit expose safe bounded operational data',async()=>{
 await pg.query("INSERT INTO email_worker_status(singleton,completed_at,outcome,accepted,failed,skipped) VALUES(true,now(),'completed',1,2,0) ON CONFLICT(singleton) DO UPDATE SET completed_at=EXCLUDED.completed_at,outcome=EXCLUDED.outcome,accepted=EXCLUDED.accepted,failed=EXCLUDED.failed,skipped=EXCLUDED.skipped");
 const operations=await call({query:{view:'operations'}});assert.equal(operations.status,200);assert.equal(operations.body.emailWorker.outcome,'completed');assert.equal(operations.body.emailWorker.accepted,1);assert.equal(operations.body.emailWorker.failed,2);
 assert.ok(operations.body.counts.customers>=2);assert.equal(operations.body.supportAccess,false);
 assert.equal(operations.body.counts.expired_email,(await pg.query("SELECT count(*)::int n FROM email_outbox WHERE status='expired'")).rows[0].n);
 assert.equal(operations.body.counts.pending_rewards,(await pg.query('SELECT count(*)::int n FROM promotion_rewards r WHERE NOT EXISTS(SELECT 1 FROM promotion_decisions d WHERE d.reward_id=r.id)')).rows[0].n);
 assert.equal(operations.body.counts.returns_pending,(await pg.query('SELECT count(*)::int n FROM withdrawal_payout_failures f WHERE NOT f.unsent AND NOT EXISTS(SELECT 1 FROM withdrawal_payout_refunds r WHERE r.withdrawal_id=f.withdrawal_id)')).rows[0].n);
 assert.equal(operations.body.counts.sent_unconfirmed,(await pg.query('SELECT count(*)::int n FROM withdrawal_payout_records s WHERE NOT EXISTS(SELECT 1 FROM withdrawal_payout_completions c WHERE c.withdrawal_id=s.withdrawal_id) AND NOT EXISTS(SELECT 1 FROM withdrawal_payout_failures f WHERE f.withdrawal_id=s.withdrawal_id)')).rows[0].n);
 assert.equal(operations.body.counts.prepared_over_24h,(await pg.query("SELECT count(*)::int n FROM withdrawal_payout_preparations p WHERE p.created_at<now()-interval '24 hours' AND NOT EXISTS(SELECT 1 FROM withdrawal_payout_records s WHERE s.withdrawal_id=p.withdrawal_id) AND NOT EXISTS(SELECT 1 FROM withdrawal_payout_failures f WHERE f.withdrawal_id=p.withdrawal_id)")).rows[0].n);
 assert.equal(operations.body.counts.negative_available_accounts,(await pg.query('SELECT count(*)::int n FROM ledger_spendable_balances WHERE available_units::numeric<0')).rows[0].n);
 assert.ok(Number.isInteger(operations.body.counts.pending_withdrawals));assert.ok(Number.isInteger(operations.body.counts.refunded_credits));assert.ok(Number.isInteger(operations.body.counts.prepared_unsent));
 assert.ok(Object.values(operations.body.schema).every(v=>v.length===0));
 const deliveries=await call({query:{view:'deliveries'}});assert.equal(deliveries.status,200);assert.ok(deliveries.body.messages.length<=100);
 assert.ok(deliveries.body.messages.length>0);
 for(const row of deliveries.body.messages){assert.equal(row.payload,undefined);assert.equal(row.event_key,undefined);}
 assert.equal((await call({query:{view:'deliveries',status:'failed'}})).body.messages.every(m=>m.status==='failed'),true);
 assert.equal((await call({query:{view:'deliveries',status:'invalid'}})).status,400);
 const audit=await call({query:{view:'audit'}});assert.equal(audit.status,200);assert.ok(audit.body.events.length<=100);assert.ok(audit.body.events.some(e=>e.source==='balance'));
 for(const row of audit.body.events){assert.equal(row.payload,undefined);assert.equal(row.note,undefined);assert.equal(row.before_state,undefined);}
 for(const result of [operations,deliveries,audit])for(const key of ['password_hash','mfa_secret','token_hash'])assert.equal(JSON.stringify(result.body).includes(key),false);
});
test('registered account directory has stable non-overlapping pages and safe fields',async()=>{
 for(let n=0;n<32;n++)await pg.query('INSERT INTO app_users(id,email,password_hash) VALUES($1,$2,$3)',[randomUUID(),`directory-${n}@example.invalid`,'not-a-login']);
 const first=await call({query:{view:'directory'}});assert.equal(first.status,200);assert.equal(first.body.customers.length,30);assert.ok(first.body.nextCursor);
 const second=await call({query:{view:'directory',before:first.body.nextCursor}});assert.equal(second.status,200);
 const ids=new Set(first.body.customers.map(c=>c.id));assert.ok(second.body.customers.length>0);assert.ok(second.body.customers.every(c=>!ids.has(c.id)));
 assert.deepEqual(Object.keys(first.body.customers[0]).sort(),['created_at','email','email_verified_at','id']);
 assert.equal((await call({query:{view:'directory',before:'invalid'}})).status,400);
});
test('bounded email action requires confirmation, records intent and preserves retry limits',async()=>{
 assert.equal((await call({method:'POST',data:{action:'dispatch-due-emails',currentPassword:password}})).status,400);
 assert.equal((await call({method:'POST',data:{action:'dispatch-due-emails',acknowledged:true}})).status,503);
 assert.equal((await call({method:'POST',data:{action:'dispatch-due-emails',acknowledged:true,currentPassword:password}})).status,503);
 let sent=0;const originalFetch=globalThis.fetch;globalThis.fetch=async()=>{sent++;return {ok:true,json:async()=>({id:randomUUID()})};};
 process.env.RESEND_API_KEY='test-only';process.env.EMAIL_FROM='test@example.invalid';
 try{
  const result=await call({method:'POST',data:{action:'dispatch-due-emails',acknowledged:true,currentPassword:password}});assert.equal(result.status,200);assert.ok(sent<=3);assert.ok(result.body.accepted<=3);
  assert.equal((await pg.query("SELECT count(*) FROM security_events WHERE action='admin.email.dispatch_due'")).rows[0].count,1);
 }finally{globalThis.fetch=originalFetch;delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;}
});

test('limited Admin can invite their customers but cannot grant staff access or see another creator’s invitations',async()=>{
 const limited=randomUUID(),otherAdmin=randomUUID(),limitedToken='e'.repeat(64),otherToken='f'.repeat(64);
 for(const [id,auth,email]of [[limited,limitedToken,'limited-inviter@example.invalid'],[otherAdmin,otherToken,'other-inviter@example.invalid']]){
  await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,$2,$3,now(),'test-secret')",[id,email,await hashPassword(password)]);
  await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"customers\"]',1,$2)",[id,admin]);
  await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(auth).digest('hex'),id]);
 }
 const requestId=randomUUID(),payload={action:'staff-management',sendEmail:true,operation:'user.create',requestId,role:'customer',active:true,permissions:[],revision:0,reason:'Customer invitation requested by account team',name:'Limited Invite',email:'limited-invite@example.invalid',currentPassword:password};
 const create=(data=payload,auth=limitedToken)=>call({method:'POST',auth,data});
 const originalFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({id:'test-limited-invitation'})});process.env.RESEND_API_KEY='test-only';process.env.EMAIL_FROM='test@example.invalid';
 try{
  for(const extra of [{role:'admin',permissions:['customers']},{role:'super_admin'},{permissions:['customers']},{operation:'staff.set',userId:customer}])assert.equal((await create({...payload,...extra})).status,403);
  assert.equal((await create()).status,200);assert.equal((await create()).status,200,'stable retry succeeds without duplicate customer');
  assert.equal((await create(payload,otherToken)).status,409,'another Admin cannot adopt this operation ID');
  const own=await call({auth:limitedToken,query:{view:'staff'}});assert.equal(own.status,200);assert.equal(own.body.customerInvitesOnly,true);assert.deepEqual(own.body.users.map(u=>u.id),[requestId]);assert.deepEqual(own.body.permissions,[]);assert.ok(own.body.events.every(e=>e.actor_id===limited));
  assert.deepEqual((await call({auth:otherToken,query:{view:'staff',search:'limited-invite@'}})).body.users,[]);
  assert.equal((await pg.query('SELECT count(*) FROM staff_access WHERE user_id=$1',[requestId])).rows[0].count,0);
  assert.equal((await pg.query('SELECT count(*) FROM ledger_accounts WHERE user_id=$1',[requestId])).rows[0].count,0);
  assert.equal((await pg.query('SELECT count(*) FROM app_sessions WHERE user_id=$1',[requestId])).rows[0].count,0);
  assert.equal((await pg.query('SELECT count(*) FROM account_legal_acceptances WHERE user_id=$1',[requestId])).rows[0].count,0);
  assert.equal((await pg.query("SELECT count(*) FROM email_outbox WHERE event_key=$1",['admin-event:admin_account_created:'+requestId])).rows[0].count,1);
  await pg.query('UPDATE customer_admin_assignments SET owner_id=$1,revision=revision+1 WHERE user_id=$2',[admin,requestId]);
  assert.equal((await create()).status,404,'former creator cannot reissue setup links by replaying creation after reassignment');
  await pg.query("UPDATE staff_access SET permissions='[\"analytics\"]' WHERE user_id=$1",[limited]);
  assert.equal((await create()).status,403);assert.equal((await call({auth:limitedToken,query:{view:'staff'}})).status,403);
 }finally{globalThis.fetch=originalFetch;delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;}
});

test('investment customer management enforces ownership, safe portfolios, conflicts, session revocation and access restrictions',async()=>{
 const managed=randomUUID(),manager=randomUUID(),managerToken='9'.repeat(64),managedToken='8'.repeat(64);
 for(const [id,email]of [[managed,'managed-investor@example.invalid'],[manager,'portfolio-manager@example.invalid']])await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,$2,$3,now(),'test-mfa')",[id,email,await hashPassword(password)]);
 await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"customers\"]',1,$2)",[manager,admin]);
 for(const [id,t]of [[managed,managedToken],[manager,managerToken]])await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(t).digest('hex'),id]);
 const view=auth=>call({auth,query:{view:'customer-management',id:managed}});
 const operation=(operation,extra={},auth=token)=>call({auth,method:'POST',data:{action:'customer-management',operation,customerId:managed,requestId:randomUUID(),revision:0,reason:'Approved investment customer operation',currentPassword:password,...extra}});
 assert.equal((await view(managerToken)).status,404);
 assert.equal((await operation('owner.set',{ownerId:manager})).status,200);
 assert.equal((await view(managerToken)).status,200);
 assert.equal((await call({auth:managerToken,query:{view:'customers',search:'managed-investor@'}})).body.customers.length,1);
 assert.equal((await call({auth:managerToken,query:{view:'account',id:customer}})).status,404);
 assert.equal((await call({auth:managerToken,query:{view:'customer-workspace',id:customer}})).status,404);
 assert.equal((await operation('owner.set',{ownerId:admin,revision:1},managerToken)).status,403);
 assert.equal((await operation('access.set',{status:'suspended',expectedStatus:'active'},managerToken)).status,200);assert.equal((await operation('access.set',{status:'active',expectedStatus:'suspended'},managerToken)).status,200);
 assert.equal((await operation('portfolio.create',{label:'Not a bank account',strategy:'checking'},managerToken)).status,400);
 const requestId=randomUUID(),portfolio={requestId,label:'Long-term crypto plan',strategy:'crypto'};
 assert.equal((await operation('portfolio.create',portfolio,managerToken)).status,200);
 assert.equal((await operation('portfolio.create',portfolio,managerToken)).status,200);
 let loaded=(await view(managerToken)).body;assert.equal(loaded.portfolios.length,1);assert.equal(loaded.portfolios[0].label,portfolio.label);
 assert.equal((await pg.query('SELECT count(*) FROM ledger_accounts WHERE user_id=$1',[managed])).rows[0].count,0);
 assert.equal((await pg.query("SELECT count(*) FROM email_outbox WHERE event_key=$1",['customer-management:'+requestId])).rows[0].count,1);
 assert.equal((await operation('portfolio.update',{portfolioId:requestId,label:'Closed investment plan',status:'closed',revision:1},managerToken)).status,200);
 assert.equal((await operation('portfolio.update',{portfolioId:requestId,label:'Reopened',status:'open',revision:2},managerToken)).status,409);
 assert.equal((await operation('profile.update',{name:'Updated Investor',expectedProfile:loaded.customer.profile},managerToken)).status,200);
 assert.equal((await operation('profile.update',{name:'Stale Investor',expectedProfile:loaded.customer.profile},managerToken)).status,409);
 assert.equal((await operation('sessions.revoke',{},managerToken)).status,200);
 assert.equal((await pg.query('SELECT count(*) FROM app_sessions WHERE user_id=$1',[managed])).rows[0].count,0);
 assert.equal((await operation('access.set',{status:'suspended',expectedStatus:'active'})).status,200);
 await assert.rejects(pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",['7'.repeat(64),managed]),/restricted/);
 const {default:authHandler}=await import('../server/routes/account.mjs');let status=200;
 await authHandler({method:'POST',body:{action:'login',email:'managed-investor@example.invalid',password},headers:{origin:'https://invemon.example','content-type':'application/json','x-forwarded-for':'restricted-investor'}},{setHeader(){},status(n){status=n;return this;},json(){return this;}});assert.equal(status,401);
 assert.equal((await operation('access.set',{status:'active',expectedStatus:'suspended'})).status,200);
 assert.equal((await operation('owner.set',{ownerId:admin,revision:1})).status,200);
 assert.equal((await view(managerToken)).status,404);
 await pg.query('UPDATE staff_access SET permissions=$1::jsonb WHERE user_id=$2',[JSON.stringify(['customers','withdrawals','deposits','orders','analytics']),manager]);
 assert.deepEqual((await call({auth:managerToken})).body.requests,[]);
 assert.equal((await call({auth:managerToken,query:{view:'history',id:reservation}})).status,404);
 assert.equal((await call({auth:managerToken,query:{view:'history',id:'invalid'}})).status,400);
 assert.deepEqual((await call({auth:managerToken,query:{view:'deposits'}})).body.deposits,[]);
 assert.equal((await call({auth:managerToken,method:'POST',data:{action:'review',id:reservation,revision:0,decision:'reviewing',note:'Must not access another owner',currentPassword:password}})).status,403);
 assert.equal((await call({auth:managerToken,query:{view:'customers',search:'managed-investor@'}})).body.customers.length,0);
 assert.equal((await operation('portfolio.create',{label:'Must not work',strategy:'crypto'},managerToken)).status,404);
 assert.equal((await operation('access.set',{customerId:admin,status:'suspended',expectedStatus:'active'})).status,403);
 for(const command of ['DELETE FROM customer_management_events','UPDATE customer_management_events SET action=\'rewritten\'','TRUNCATE customer_management_events'])await assert.rejects(pg.exec(command),/immutable/);
 const safe=(await pg.query("SELECT title,description FROM customer_activity_events WHERE id=$1",['management:'+requestId])).rows[0];assert.equal(safe.title,'Investment portfolio created');assert.equal(JSON.stringify(safe).includes('Approved investment'),false);
});

test('management outbox failure rolls back portfolio, audit event and access changes',async()=>{
 const target=randomUUID();await pg.query('INSERT INTO app_users(id,email,password_hash) VALUES($1,$2,$3)',[target,'rollback-investment@example.invalid','unused']);
 await pg.exec("CREATE FUNCTION fail_customer_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type='admin_account_updated' THEN RAISE EXCEPTION 'customer notice unavailable'; END IF; RETURN NEW; END; $$; CREATE TRIGGER fail_customer_notice BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION fail_customer_notice();");
 try{
  const id=randomUUID();await assert.rejects(pg.query('SELECT manage_investment_customer($1,$2,$3,$4,$5,0,true)',[id,admin,target,'portfolio.create',JSON.stringify({label:'Rollback plan',strategy:'crypto',reason:'Rollback regression'})]),/notice unavailable/);
  assert.equal((await pg.query('SELECT count(*) FROM investment_portfolios WHERE id=$1',[id])).rows[0].count,0);
  assert.equal((await pg.query('SELECT count(*) FROM customer_management_events WHERE id=$1',[id])).rows[0].count,0);
  await assert.rejects(pg.query('SELECT manage_investment_customer($1,$2,$3,$4,$5,0,true)',[randomUUID(),admin,target,'access.set',JSON.stringify({status:'suspended',expectedStatus:'active',reason:'Rollback access test'})]),/notice unavailable/);
  assert.equal((await pg.query('SELECT access_status FROM app_users WHERE id=$1',[target])).rows[0].access_status,'active');
 }finally{await pg.exec('DROP TRIGGER fail_customer_notice ON email_outbox; DROP FUNCTION fail_customer_notice();');}
});
test('expanded limited Admin actions stay assigned-customer scoped and excluded powers remain denied',async()=>{
 const limited=randomUUID(),owned=randomUUID(),unowned=randomUUID(),auth='6'.repeat(64);
 for(const [id,email]of [[limited,'expanded-admin@example.invalid'],[owned,'expanded-owned@example.invalid'],[unowned,'expanded-unowned@example.invalid']])await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,$2,$3,now(),'test-only')",[id,email,await hashPassword(password)]);
 await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"customers\",\"orders\",\"deposits\",\"withdrawals\",\"analytics\"]',1,$2)",[limited,admin]);
 await pg.query('INSERT INTO customer_admin_assignments(user_id,owner_id) VALUES($1,$2)',[owned,limited]);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(auth).digest('hex'),limited]);
 process.env.ADMIN_BALANCE_ADJUSTMENTS_ENABLED='true';
 const credit={action:'balance-adjustment',id:randomUUID(),customerId:owned,asset:'USD:BANK',amount:'5.00',direction:'credit',expectedUnits:'0',evidenceRef:'expanded-limited-credit',reason:'Independently reviewed assigned customer correction',acknowledged:true,currentPassword:password};
 try{
  assert.equal((await call({auth,method:'POST',data:credit})).status,200);
  assert.equal((await call({auth,method:'POST',data:{...credit,id:randomUUID(),customerId:unowned,evidenceRef:'must-not-credit'}})).status,404);
  const op={action:'customer-management',operation:'access.set',customerId:owned,requestId:randomUUID(),revision:0,status:'suspended',expectedStatus:'active',reason:'Customer access review requested',currentPassword:password};
  assert.equal((await call({auth,method:'POST',data:op})).status,200);
  assert.equal((await call({auth,method:'POST',data:{...op,requestId:randomUUID(),status:'active',expectedStatus:'suspended'}})).status,200);
  assert.equal((await call({auth,method:'POST',data:{...op,requestId:randomUUID(),operation:'owner.set',ownerId:admin}})).status,403);
  for(const view of ['directory','operations','deliveries','audit'])assert.equal((await call({auth,query:{view}})).status,403);
  assert.equal((await call({auth,query:{view:'inventory'}})).status,200);
  const inv=(await pg.query('SELECT account_id FROM dealer_inventory_accounts LIMIT 1')).rows[0];assert.ok(inv);
  assert.equal((await call({auth,method:'POST',data:{action:'inventory',operation:'inventory.evidence',id:inv.account_id,note:'Limited Admin reviewed inventory evidence',config:{reference:'limited-admin-evidence'},currentPassword:password}})).status,200);
  assert.equal((await call({auth,method:'POST',data:{action:'inventory',operation:'inventory.evidence',id:randomUUID(),note:'Reviewed inventory evidence',config:{reference:'review-only'}}})).status,404);
  assert.equal((await call({auth,method:'POST',data:{action:'staff-management',operation:'staff.set',userId:unowned,requestId:randomUUID(),role:'admin',permissions:['customers'],revision:0,active:true,reason:'Forbidden privilege grant attempt',currentPassword:password}})).status,403);
  const originalFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({id:'test-setup-mail'})});process.env.RESEND_API_KEY='test-only';process.env.EMAIL_FROM='test@example.invalid';
  try{const setup={action:'staff-management',operation:'setup.send',userId:owned,requestId:randomUUID(),reason:'Resend customer account setup links',currentPassword:password};assert.equal((await call({auth,method:'POST',data:setup})).status,200);assert.equal((await call({auth,method:'POST',data:{...setup,userId:unowned,requestId:randomUUID()}})).status,404);}finally{globalThis.fetch=originalFetch;delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;}
 }finally{delete process.env.ADMIN_BALANCE_ADJUSTMENTS_ENABLED;}
});
test('direct Admin-created accounts use a password and send no mail unless explicitly selected',async()=>{
 const id=randomUUID(),initialPassword='Direct account secret 123!';
 const payload={requestId:id,name:'Direct Customer',email:'direct-create@example.invalid',sendEmail:undefined,initialPassword};
 const beforeMail=(await pg.query('SELECT count(*) FROM email_outbox')).rows[0].count;
 assert.equal((await staffOperation('user.create',{...payload,initialPassword:''})).status,400);
 assert.equal((await staffOperation('user.create',payload)).status,200);
 const retry=await staffOperation('user.create',payload);assert.equal(retry.status,200);assert.equal(retry.body.emailStatus,'not_requested');
 const {checkPassword}=await import('../server/core.mjs');const created=(await pg.query('SELECT * FROM app_users WHERE id=$1',[id])).rows[0];assert.equal(await checkPassword(initialPassword,created.password_hash),true);assert.equal(created.email_verified_at,null);assert.equal(created.mfa_secret,null);
 assert.equal((await pg.query('SELECT count(*) FROM email_outbox')).rows[0].count,beforeMail);
 assert.equal((await pg.query('SELECT count(*) FROM account_action_tokens WHERE user_id=$1',[id])).rows[0].count,0);
 assert.equal((await pg.query('SELECT count(*)::int n FROM signup_alert_jobs j JOIN admin_notifications n ON n.id=j.notification_id WHERE n.user_id=$1',[id])).rows[0].n,1);
 const event=(await pg.query('SELECT payload FROM staff_management_events WHERE id=$1',[id])).rows[0].payload;assert.equal(event.sendEmail,false);assert.equal(event.passwordProvided,true);assert.equal(JSON.stringify(event).includes(initialPassword),false);
 assert.equal((await staffOperation('user.create',{...payload,initialPassword:'Different password 123!'})).status,409);
 assert.equal((await staffOperation('user.create',{...payload,sendEmail:true})).status,503,'email opt-in must fail closed without provider configuration');
 const withMail=randomUUID(),originalFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({id:'test-optional-mail'})});process.env.RESEND_API_KEY='test-only';process.env.EMAIL_FROM='test@example.invalid';
 try{const r=await staffOperation('user.create',{...payload,requestId:withMail,email:'opt-in-direct@example.invalid',sendEmail:true});assert.equal(r.status,200);assert.equal(r.body.emailStatus,'requested');const tokens=(await pg.query('SELECT purpose FROM account_action_tokens WHERE user_id=$1',[withMail])).rows;assert.deepEqual(tokens.map(t=>t.purpose),['verify']);assert.equal((await pg.query("SELECT count(*) FROM email_outbox WHERE user_id=$1 AND type='admin_account_created'",[withMail])).rows[0].count,1);}finally{globalThis.fetch=originalFetch;delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;}
});

test('only one Super Admin may decide withdrawals; scoped staff and legacy admins are read-only',async()=>{
 const staff=randomUUID(),legacy=randomUUID(),owned=randomUUID(),heldAccount=randomUUID(),requestId=randomUUID();
 const staffToken=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
 const legacyToken=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
 const hash=await hashPassword(password);
 for(const [id,email] of [[staff,'withdrawal-reader@example.invalid'],[legacy,'legacy-withdrawal-reader@example.invalid'],[owned,'withdrawal-reader-customer@example.invalid']])
  await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,$2,$3,now(),'test-mfa')",[id,email,hash]);
 for(const [id,sessionToken] of [[staff,staffToken],[legacy,legacyToken]])
  await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(sessionToken).digest('hex'),id]);
 await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"withdrawals\"]',1,$2)",[staff,admin]);
 await pg.query('INSERT INTO customer_admin_assignments(user_id,owner_id) VALUES($1,$2)',[owned,staff]);
 await pg.query("INSERT INTO ledger_accounts VALUES($1,'USD:BANK','customer_liability',$2)",[heldAccount,owned]);
 await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),'super-only-review-credit','super-only-review-evidence',JSON.stringify([{accountId:heldAccount,asset:'USD:BANK',units:'-1000'},{accountId:custody,asset:'USD:BANK',units:'1000'}])]);
 await pg.query('SELECT reserve_customer_funds($1,$2,$3,$4,$5,$6,$7)',[requestId,owned,heldAccount,'USD:BANK','500','withdrawal','super-only-review']);
 const saved=process.env.FUNDING_ADMIN_IDS;process.env.FUNDING_ADMIN_IDS=[admin,legacy].join(',');
 try{
  const scoped=await call({auth:staffToken});assert.equal(scoped.status,200);assert.ok(scoped.body.requests.some(r=>r.id===requestId));
  assert.equal((await call({auth:staffToken,query:{view:'history',id:requestId}})).status,200);
  for(const auth of [staffToken,legacyToken])for(const decision of ['reviewing','approved','rejected']){
   const response=await call({auth,method:'POST',data:{action:'review',id:requestId,revision:0,decision,note:'Reviewed request',currentPassword:password,role:'super_admin'}});
   assert.equal(response.status,403,`${decision} cannot be recorded by limited or legacy admin`);
  }
  assert.equal((await pg.query('SELECT count(*)::int n FROM admin_review_events WHERE reservation_id=$1',[requestId])).rows[0].n,0);
  assert.equal((await pg.query('SELECT state FROM fund_reservation_states WHERE id=$1',[requestId])).rows[0].state,'held');
  const approved=await call({method:'POST',data:{action:'review',id:requestId,revision:0,decision:'approved',note:'Single authorized approval',currentPassword:password}});assert.equal(approved.status,200);
  assert.equal((await pg.query('SELECT actor_id FROM admin_review_events WHERE reservation_id=$1',[requestId])).rows[0].actor_id,admin);
  const previousSuper=process.env.SUPER_ADMIN_IDS;process.env.SUPER_ADMIN_IDS='';
  try{assert.equal((await call({method:'POST',data:{action:'review',id:requestId,revision:1,decision:'rejected',note:'Revoked privilege',currentPassword:password}})).status,403);}
  finally{process.env.SUPER_ADMIN_IDS=previousSuper;}
  assert.equal((await pg.query('SELECT state FROM fund_reservation_states WHERE id=$1',[requestId])).rows[0].state,'held','removing Super Admin access is enforced on the next request');
 }finally{if(saved===undefined)delete process.env.FUNDING_ADMIN_IDS;else process.env.FUNDING_ADMIN_IDS=saved;}
});

test('withdrawal queue searches and pages authorized history without losing tied timestamps or leaking another customer',async()=>{
 const pager=randomUUID(),staff=randomUUID(),outsider=randomUUID(),pagerAccount=randomUUID(),otherAccount=randomUUID();
 const pass=await hashPassword(password),auth=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
 for(const [id,email] of [[pager,'queue-pagination@example.invalid'],[staff,'queue-staff@example.invalid'],[outsider,'queue-other@example.invalid']])
  await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,$2,$3,now(),'test-mfa')",[id,email,pass]);
 await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"withdrawals\"]',1,$2)",[staff,admin]);
 await pg.query('INSERT INTO customer_admin_assignments(user_id,owner_id) VALUES($1,$2)',[pager,staff]);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(auth).digest('hex'),staff]);
 for(const [id,owner] of [[pagerAccount,pager],[otherAccount,outsider]]){
  await pg.query("INSERT INTO ledger_accounts VALUES($1,'USD:BANK','customer_liability',$2)",[id,owner]);
  await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),`queue-credit-${id}`,`queue-evidence-${id}`,JSON.stringify([{accountId:id,asset:'USD:BANK',units:'-1000'},{accountId:custody,asset:'USD:BANK',units:'1000'}])]);
 }
 await pg.query("SELECT reserve_customer_funds(gen_random_uuid(),$1,$2,'USD:BANK','1','withdrawal','queue-page-'||n::text) FROM generate_series(1,105) n",[pager,pagerAccount]);
 const otherId=randomUUID();await pg.query("SELECT reserve_customer_funds($1,$2,$3,'USD:BANK','1','withdrawal','queue-other')",[otherId,outsider,otherAccount]);
 const first=await call({auth,query:{view:'queue',search:'queue-pagination',status:'pending'}});
 assert.equal(first.status,200);assert.equal(first.body.requests.length,100);assert.ok(first.body.nextCursor);
 assert.ok(first.body.requests.every(r=>r.user_id===pager));
 const cursor=first.body.nextCursor;
 assert.equal((await call({method:'POST',data:{action:'review',id:cursor,revision:0,decision:'approved',note:'Reviewed pagination test',currentPassword:password}})).status,200);
 const second=await call({auth,query:{view:'queue',search:'queue-pagination',status:'pending',before:cursor}});
 assert.equal(second.status,200);assert.equal(second.body.requests.length,5);assert.equal(second.body.nextCursor,null);
 assert.equal(new Set([...first.body.requests,...second.body.requests].map(r=>r.id)).size,105);
 const approved=await call({auth,query:{view:'queue',search:'queue-pagination',status:'approved'}});
 assert.deepEqual(approved.body.requests.map(r=>r.id),[cursor]);
 assert.deepEqual((await call({auth,query:{view:'queue',search:'queue-other'}})).body.requests,[]);
 assert.deepEqual((await call({auth,query:{view:'queue',before:otherId}})).body.requests,[]);
 for(const query of [{view:'queue',before:'not-a-uuid'},{view:'queue',status:'paid'},{view:'queue',search:'x'.repeat(101)}])assert.equal((await call({auth,query})).status,400);
});

test('deposit monitor searches and pages production records within customer scope',async()=>{
 const owner=randomUUID(),other=randomUUID(),staff=randomUUID(),auth=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-',''),pass=await hashPassword(password);
 for(const [id,email] of [[owner,'deposit-paging@example.invalid'],[other,'deposit-other@example.invalid'],[staff,'deposit-staff@example.invalid']])await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,$2,$3,now(),'test-mfa')",[id,email,pass]);
 await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"deposits\"]',1,$2)",[staff,admin]);
 await pg.query('INSERT INTO customer_admin_assignments(user_id,owner_id) VALUES($1,$2)',[owner,staff]);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(auth).digest('hex'),staff]);
 await pg.query("INSERT INTO funding_requests(id,user_id,environment,amount_usd,provider_id) SELECT gen_random_uuid(),$1,'production',10,'deposit-page-'||n::text FROM generate_series(1,105)n",[owner]);
 const foreignId=randomUUID(),sandboxId=randomUUID();
 await pg.query("INSERT INTO funding_requests(id,user_id,environment,amount_usd,provider_id) VALUES($1,$3,'production',1,'deposit-unowned'),($2,$4,'sandbox',1,'deposit-sandbox')",[foreignId,sandboxId,other,owner]);
 const first=await call({auth,query:{view:'deposits',search:'deposit-paging'}});assert.equal(first.status,200);assert.equal(first.body.deposits.length,100);assert.ok(first.body.nextCursor);
 const second=await call({auth,query:{view:'deposits',search:'deposit-paging',before:first.body.nextCursor}});assert.equal(second.status,200);assert.equal(second.body.deposits.length,5);assert.equal(second.body.nextCursor,null);
 assert.equal(new Set([...first.body.deposits,...second.body.deposits].map(r=>r.id)).size,105);
 assert.equal((await call({auth,query:{view:'deposits',search:'deposit-page-42'}})).body.deposits.length,1);
 assert.deepEqual((await call({auth,query:{view:'deposits',search:'deposit-unowned'}})).body.deposits,[]);
 assert.deepEqual((await call({auth,query:{view:'deposits',search:'deposit-sandbox'}})).body.deposits,[]);
 assert.deepEqual((await call({auth,query:{view:'deposits',before:foreignId}})).body.deposits,[]);
 assert.equal((await call({auth,query:{view:'deposits',before:'invalid'}})).status,400);
});

test('Super Admin can page historical delivery status without exposing email payloads',async()=>{
 const owner=randomUUID();await pg.query("INSERT INTO app_users(id,email,password_hash) VALUES($1,'delivery-page@example.invalid',$2)",[owner,await hashPassword(password)]);
 const inserted=(await pg.query("INSERT INTO email_outbox(id,user_id,event_key,type,payload,status) SELECT gen_random_uuid(),$1,'page-delivery-'||n::text,'preview',jsonb_build_object('secret','never-return-this'),'expired' FROM generate_series(1,105)n RETURNING id",[owner])).rows.map(r=>r.id);
 const first=await call({query:{view:'deliveries',status:'expired'}});assert.equal(first.status,200);assert.equal(first.body.messages.length,100);assert.ok(first.body.nextCursor);
 await pg.query("UPDATE email_outbox SET status='accepted' WHERE id=$1",[first.body.nextCursor]);
 const second=await call({query:{view:'deliveries',status:'expired',before:first.body.nextCursor}});assert.equal(second.status,200);
 const combined=[...first.body.messages,...second.body.messages];assert.equal(new Set(combined.filter(r=>inserted.includes(r.id)).map(r=>r.id)).size,105);
 assert.ok(combined.every(r=>r.payload===undefined&&r.event_key===undefined));
 assert.equal((await call({query:{view:'deliveries',status:'expired',before:'bad'}})).status,400);
 assert.equal((await call({auth:customerToken,query:{view:'deliveries'}})).status,403);
});

test('execution queue pages searchable orders and enforces assignment on results and cursors',async()=>{
 const owner=randomUUID(),other=randomUUID(),staff=randomUUID(),accountId=randomUUID(),auth=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-',''),pass=await hashPassword(password);
 for(const [id,email] of [[owner,'order-paging@example.invalid'],[other,'order-other@example.invalid'],[staff,'order-staff@example.invalid']])await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,$2,$3,now(),'test-mfa')",[id,email,pass]);
 await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"orders\"]',1,$2)",[staff,admin]);
 await pg.query('INSERT INTO customer_admin_assignments(user_id,owner_id) VALUES($1,$2)',[owner,staff]);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(auth).digest('hex'),staff]);
 await pg.query("INSERT INTO ledger_accounts VALUES($1,'USD:BANK','customer_liability',$2)",[accountId,owner]);
 await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),'order-paging-credit','order-paging-evidence',JSON.stringify([{accountId,asset:'USD:BANK',units:'-1000'},{accountId:custody,asset:'USD:BANK',units:'1000'}])]);
 await pg.query("INSERT INTO execution_quotes(id,user_id,operation,source_account_id,source_asset,source_units,target_symbol,target_units,target_decimals,fee_units,provider,provider_quote_ref,expires_at) SELECT gen_random_uuid(),$1,'stock_buy',$2,'USD:BANK',1,'PAGE',1,0,0,'page-provider','quote-page-'||n,now()+interval '1 day' FROM generate_series(1,105)n",[owner,accountId]);
 await pg.query("SELECT accept_execution_quote(gen_random_uuid(),$1,id,gen_random_uuid()) FROM execution_quotes WHERE user_id=$1",[owner]);
 const first=await call({auth,query:{view:'orders',search:'order-paging'}});assert.equal(first.status,200);assert.equal(first.body.orders.length,100);assert.ok(first.body.nextCursor);
 const second=await call({auth,query:{view:'orders',search:'order-paging',before:first.body.nextCursor}});assert.equal(second.status,200);assert.equal(second.body.orders.length,5);assert.equal(second.body.nextCursor,null);
 assert.equal(new Set([...first.body.orders,...second.body.orders].map(r=>r.id)).size,105);
 assert.equal((await call({auth,query:{view:'orders',search:'page-provider'}})).body.orders.length,100);
 assert.equal((await call({auth,query:{view:'orders',before:'bad'}})).status,400);
 assert.equal((await call({auth:customerToken,query:{view:'orders'}})).status,403);
});

test('website traffic is restricted to MFA-verified Super Admins even if staff can view analytics',async()=>{
 process.env.SUPER_ADMIN_IDS='';process.env.FUNDING_ADMIN_IDS=admin;
 assert.equal((await call({query:{view:'website-traffic'}})).status,403);
 assert.equal((await call({query:{view:'website-traffic'},auth:customerToken})).status,403);
 assert.equal((await call({query:{view:'website-traffic'},auth:''})).status,401);
 process.env.SUPER_ADMIN_IDS=admin;
 const response=await call({query:{view:'website-traffic'}});
 assert.equal(response.status,503);assert.match(response.body.error,/not configured/);
});

test('admin writes rely on the authenticated email- and MFA-verified session without a second password prompt',async()=>{
 const {isAuthenticatedSuperAdmin}=await import('../server/admin-roles.mjs');
 const old=process.env.SUPER_ADMIN_IDS;process.env.SUPER_ADMIN_IDS=admin;
 const verified={id:admin,email_verified_at:new Date(),mfa_secret:'configured',mfa_verified:true};
 assert.equal(isAuthenticatedSuperAdmin(verified),true);
 for(const change of [{id:customer},{email_verified_at:null},{mfa_secret:null},{mfa_verified:false}])assert.equal(isAuthenticatedSuperAdmin({...verified,...change}),false);
 if(old===undefined)delete process.env.SUPER_ADMIN_IDS;else process.env.SUPER_ADMIN_IDS=old;
});

test('staff account and event pages preserve ties and limited-admin ownership scope',async()=>{
 const manager=randomUUID(),managerToken=createHash('sha256').update(randomUUID()).digest('hex'),outsider=randomUUID();
 await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,'pagination-manager@example.invalid',$2,now(),'test'),($3,'pagination-outsider@example.invalid',$2,now(),'test')",[manager,await hashPassword(password),outsider]);
 await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"customers\"]',1,$2)",[manager,admin]);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(managerToken).digest('hex'),manager]);
 await pg.query("INSERT INTO app_users(id,email,password_hash,created_at) SELECT gen_random_uuid(),'staffpage-'||n||'@example.invalid','unused','2026-01-01T00:00:00Z' FROM generate_series(1,105) n");
 await pg.query("INSERT INTO staff_management_events(id,actor_id,user_id,action,payload,created_at) SELECT gen_random_uuid(),$1,id,'user.create','{\"reason\":\"pagination test\",\"sendEmail\":false}'::jsonb,'2026-01-01T00:00:00Z' FROM app_users WHERE email LIKE 'staffpage-%@example.invalid'",[manager]);
 const first=await call({auth:managerToken,query:{view:'staff',search:'staffpage-'}});assert.equal(first.status,200);assert.equal(first.body.users.length,100);assert.ok(first.body.usersNextCursor);assert.equal(first.body.events.length,100);assert.ok(first.body.eventsNextCursor);
 const next=await call({auth:managerToken,query:{view:'staff',search:'staffpage-',usersBefore:first.body.usersNextCursor,eventsBefore:first.body.eventsNextCursor}});assert.equal(next.status,200);assert.equal(next.body.users.length,5);assert.equal(next.body.events.length,5);assert.equal(new Set([...first.body.users,...next.body.users].map(x=>x.id)).size,105);assert.equal(new Set([...first.body.events,...next.body.events].map(x=>x.id)).size,105);
 assert.deepEqual((await call({auth:managerToken,query:{view:'staff',search:'staffpage-',usersBefore:outsider}})).body.users,[]);
 assert.equal((await call({auth:managerToken,query:{view:'staff',usersBefore:'bad'}})).status,400);
 await pg.query('DELETE FROM app_rate_limits');
 const superFirst=await call({query:{view:'staff',search:'staffpage-'}});assert.equal(superFirst.status,200,JSON.stringify(superFirst.body));const superNext=await call({query:{view:'staff',search:'staffpage-',usersBefore:superFirst.body.usersNextCursor}});assert.equal(superNext.status,200,JSON.stringify(superNext.body));assert.equal(superFirst.body.users.length,100);assert.equal(superNext.body.users.length,5);
});

test('Super Admin ledger browser returns exact complete journals with scoped search and keyset pagination',async()=>{
 const asset='TEST:LEDGER',liability=randomUUID(),business=randomUUID(),manager=randomUUID(),managerToken=createHash('sha256').update(randomUUID()).digest('hex');
 await pg.query('INSERT INTO ledger_assets(code,decimals) VALUES ($1,2)',[asset]);
 await pg.query("INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES($1,$2,'customer_liability',$3),($4,$2,'custody',NULL)",[liability,asset,customer,business]);
 await pg.exec('BEGIN');
 for(let n=0;n<35;n++)await pg.query('SELECT ledger_post($1,$2,$3,$4::jsonb,NULL)',[randomUUID(),`ledger-browser-key-${n}`,`private-evidence-${n}`,JSON.stringify([{accountId:liability,asset,units:'-900719925474099312345'},{accountId:business,asset,units:'900719925474099312345'}])]);
 await pg.exec('COMMIT');
 const first=await call({query:{view:'ledger',search:asset}});assert.equal(first.status,200);assert.equal(first.body.journals.length,30);assert.ok(first.body.nextCursor);
 for(const journal of first.body.journals){assert.equal(journal.entries.length,2);assert.equal(journal.entries[0].units,'-900719925474099312345');assert.equal(journal.entries[1].units,'900719925474099312345');assert.equal(journal.payload,undefined);assert.equal(journal.evidence_ref,undefined);}
 const second=await call({query:{view:'ledger',search:asset,before:first.body.nextCursor}});assert.equal(second.status,200);assert.equal(second.body.journals.length,5);assert.equal(second.body.nextCursor,null);assert.equal(new Set([...first.body.journals,...second.body.journals].map(j=>j.id)).size,35);assert.equal(new Set([...first.body.journals,...second.body.journals].map(j=>String(j.created_at))).size,1);
 const byId=await call({query:{view:'ledger',search:first.body.journals[0].id}});assert.equal(byId.body.journals.length,1);assert.equal(byId.body.journals[0].entries.length,2);
 const providerPayment=`provider-payment-${randomUUID()}`,invoice=`provider-invoice-${randomUUID()}`;
 await pg.query("INSERT INTO funding_requests(id,user_id,environment,amount_usd,provider_id,provider_payment_id,credited_journal_id,status) VALUES($1,$2,'production',1,$3,$4,$5,'finished')",[randomUUID(),customer,invoice,providerPayment,first.body.journals[0].id]);
 const byProviderRef=await call({query:{view:'ledger',search:providerPayment}});assert.equal(byProviderRef.body.journals.length,1);assert.equal(byProviderRef.body.journals[0].id,first.body.journals[0].id);assert.ok(byProviderRef.body.journals[0].external_references.some(r=>r.reference===providerPayment));assert.ok(byProviderRef.body.journals[0].external_references.some(r=>r.reference===invoice));
 const byCustomer=await call({query:{view:'ledger',search:customer}});assert.ok(byCustomer.body.journals.some(j=>j.id===first.body.journals[0].id));assert.equal(byCustomer.body.journals.find(j=>j.id===first.body.journals[0].id).entries.length,2);
 const unknownCursor=await call({query:{view:'ledger',search:asset,before:randomUUID()}});assert.equal(unknownCursor.status,200);assert.deepEqual(unknownCursor.body.journals,[]);
 assert.equal((await call({query:{view:'ledger',before:'invalid'}})).status,400);
 await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at,mfa_secret) VALUES($1,'ledger-limited@example.invalid',$2,now(),'test')",[manager,await hashPassword(password)]);
 await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"customers\",\"analytics\"]',1,$2)",[manager,admin]);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[createHash('sha256').update(managerToken).digest('hex'),manager]);
 assert.equal((await call({auth:managerToken,query:{view:'ledger',search:asset}})).status,403);assert.equal((await call({auth:null,query:{view:'ledger'}})).status,401);
});


test('incident controls are Super Admin only, revisioned and atomically audited without password re-entry',async()=>{
 const input={action:'incident-control',feature:'withdrawals',paused:true,revision:1,reason:'Investigate unusual withdrawal activity',currentPassword:password};
 assert.equal((await call({method:'POST',data:input,auth:customerToken})).status,403);
 process.env.SUPER_ADMIN_IDS='';process.env.FUNDING_ADMIN_IDS=admin;assert.equal((await call({method:'POST',data:input})).status,403);process.env.SUPER_ADMIN_IDS=admin;
 assert.equal((await call({method:'POST',data:input,origin:'https://evil.example'})).status,403);
 assert.equal((await call({method:'POST',data:{...input,reason:'short'}})).status,400);
 assert.equal((await call({method:'POST',data:input})).status,200);
 assert.equal((await call({method:'POST',data:input})).status,409);
 const state=await call({query:{view:'operations'}});assert.equal(state.body.incidentControls.find(c=>c.feature==='withdrawals').paused,true);
 await pg.query("UPDATE app_sessions SET mfa_verified=false WHERE user_id=$1",[admin]);assert.equal((await call({method:'POST',data:{...input,paused:false,revision:2}})).status,401);await pg.query("UPDATE app_sessions SET mfa_verified=true WHERE user_id=$1",[admin]);
 const audit=await call({query:{view:'audit',source:'incident_control'}});assert.ok(audit.body.events.some(e=>e.action==='control.withdrawals.paused'&&e.actor_id===admin));assert.equal(JSON.stringify(audit.body).includes(input.reason),false);
 await pg.exec("CREATE FUNCTION fail_incident_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit failed'; END; $$; CREATE TRIGGER fail_incident_audit BEFORE INSERT ON incident_control_events FOR EACH ROW EXECUTE FUNCTION fail_incident_audit()");
 try{assert.equal((await call({method:'POST',data:{...input,paused:false,revision:2}})).status,500);}finally{await pg.exec('DROP TRIGGER fail_incident_audit ON incident_control_events; DROP FUNCTION fail_incident_audit()');}
 assert.equal((await pg.query("SELECT paused FROM incident_controls WHERE feature='withdrawals'")).rows[0].paused,true);
 assert.equal((await call({method:'POST',data:{...input,paused:false,revision:2}})).status,200);
 assert.equal((await pg.query("SELECT count(*)::int n FROM incident_control_events WHERE feature='withdrawals'")).rows[0].n,2);
 await assert.rejects(pg.exec('DELETE FROM incident_control_events'),/immutable/);
});
