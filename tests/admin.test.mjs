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
async function call({method='GET',query={},data,auth=token,origin='https://invemon.example'}={}){let status=200,body;await handler({method,query,body:data,headers:{'x-forwarded-for':`192.0.2.${++calls}`,cookie:auth?`__Host-invemon-session=${auth}`:'',origin,'content-type':'application/json'}},{setHeader(){},status(n){status=n;return this;},json(v){body=v;return this;}});return{status,body};}
let reservation;
test('admin is deny-by-default and requires configured ID, verified email and MFA',async()=>{
 assert.equal((await call({auth:''})).status,401);assert.equal((await call()).status,403);
 process.env.FUNDING_ADMIN_IDS=admin;process.env.SUPER_ADMIN_IDS=admin;assert.equal((await call({auth:customerToken})).status,403);
 await pg.query('UPDATE app_sessions SET mfa_verified=false WHERE user_id=$1',[admin]);assert.equal((await call()).status,401);
 await pg.query('UPDATE app_sessions SET mfa_verified=true WHERE user_id=$1',[admin]);
 await pg.query('UPDATE app_users SET email_verified_at=NULL WHERE id=$1',[admin]);assert.equal((await call()).status,403);
 await pg.query('UPDATE app_users SET email_verified_at=now() WHERE id=$1',[admin]);assert.deepEqual((await call()).body.requests,[]);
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
test('writes enforce origin, fresh password, validation and no customer role escalation',async()=>{
 assert.equal((await call({method:'POST',origin:'https://evil.example',data:{}})).status,403);
 assert.equal((await review(0,'approved',{currentPassword:'wrong'})).status,401);
 assert.equal((await review(0,'paid')).status,400);assert.equal((await review(0,'approved',{note:''})).status,400);
 assert.equal((await call({method:'POST',auth:customerToken,data:{action:'review',role:'admin'}})).status,403);
 assert.equal((await call()).body.requests[0].revision,0);
});
test('approval keeps funds held and creates only an immutable review and audit event',async()=>{
 assert.equal((await review(0,'reviewing')).status,200);const approved=await review(1,'approved');assert.equal(approved.status,200);assert.equal(approved.body.payoutInitiated,false);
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
test('inventory controls require finance authorization, origin and password; default view is honest empty',async()=>{
 const view=await call({query:{view:'inventory'}});assert.equal(view.status,200);assert.deepEqual(view.body.inventories,[]);assert.equal(view.body.fundingEnabled,false);
 assert.equal((await call({query:{view:'inventory'},auth:customerToken})).status,403);
 assert.equal((await dealerCall('inventory.register',{asset:'USD:BANK'},{currentPassword:'wrong'})).status,401);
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
  assert.equal((await call({method:'POST',data:{action:'inventory',operation:'inventory.register',role:'super_admin'}})).status,403);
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
test('real adjustments are fail closed, Super Admin only and password protected',async()=>{
 assert.equal((await adjustment()).status,503);process.env.ADMIN_BALANCE_ADJUSTMENTS_ENABLED='true';
 process.env.SUPER_ADMIN_IDS='';assert.equal((await adjustment()).status,403);process.env.SUPER_ADMIN_IDS=admin;
 assert.equal((await adjustment({currentPassword:'incorrect'})).status,401);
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
const staffOperation=(operation,extra={})=>call({method:'POST',data:{action:'staff-management',operation,requestId:randomUUID(),role:'customer',active:true,permissions:[],revision:0,reason:'Approved manual account management',currentPassword:password,...extra}});
let invited,grantRevision=0;
test('staff management is Super Admin only, validates roles and fails closed without email delivery',async()=>{
 process.env.SUPER_ADMIN_IDS='';assert.equal((await call({query:{view:'staff'}})).status,403);assert.equal((await staffOperation('user.create')).status,403);process.env.SUPER_ADMIN_IDS=admin;
 assert.equal((await staffOperation('user.create',{name:'Invited Person',email:'invited@example.invalid',currentPassword:'wrong'})).status,401);
 assert.equal((await staffOperation('user.create',{name:'Invited Person',email:'invited@example.invalid'})).status,503);
 assert.equal((await staffOperation('staff.set',{userId:admin})).status,403);
 assert.equal((await staffOperation('staff.set',{userId:customer,role:'super_admin'})).status,400);
 assert.equal((await staffOperation('staff.set',{userId:customer,role:'admin',permissions:['balance-edit']})).status,400);
});
test('manual invitations create no money, legal acceptance, email verification or customer sessions',async()=>{
 const originalFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>({id:'test-mail'})});
 process.env.RESEND_API_KEY='test-only';process.env.EMAIL_FROM='test@example.invalid';
 try{
  const requestId=randomUUID();const payload={requestId,name:'Invited Person',email:'invited@example.invalid',role:'admin',permissions:['customers']};
  const result=await staffOperation('user.create',payload);assert.equal(result.status,200);assert.equal(result.body.id,requestId);assert.equal(result.body.customerFundsChanged,false);assert.equal(result.body.emailStatus,'requested');invited=requestId;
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
 for(const view of ['analytics','deposits','orders','inventory','staff','history'])assert.equal((await call({auth:staffToken,query:{view,id:reservation}})).status,403,view);
 assert.deepEqual((await call({auth:staffToken})).body.requests,[]);
 assert.equal((await call({method:'POST',auth:staffToken,data:{action:'review'}})).status,403);
 assert.equal((await call({method:'POST',auth:staffToken,data:{action:'staff-management'}})).status,403);
 await pg.query('UPDATE app_sessions SET mfa_verified=false WHERE user_id=$1',[invited]);assert.equal((await call({auth:staffToken,query:{view:'customers',search:'customer@'}})).status,401);await pg.query('UPDATE app_sessions SET mfa_verified=true WHERE user_id=$1',[invited]);
 const id=randomUUID(),data={requestId:id,userId:invited,role:'admin',active:false,permissions:['customers'],revision:grantRevision};
 assert.equal((await staffOperation('staff.set',data)).status,200);assert.equal((await staffOperation('staff.set',data)).status,200);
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
