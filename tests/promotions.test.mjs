import {test,mock,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const pg=new PGlite();after(()=>pg.close());
for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL(`../db/${file}`,import.meta.url),'utf8'));
function query(text,values=[]){return{text,values,then(resolve,reject){return pg.query(text,values).then(r=>r.rows).then(resolve,reject);}};}
const sql=(parts,...values)=>query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values);
sql.transaction=statements=>pg.transaction(async tx=>{const rows=[];for(const statement of statements)rows.push((await tx.query(statement.text,statement.values)).rows);return rows;});
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test-only';process.env.APP_ORIGIN='https://invemon.example';process.env.NODE_ENV='production';delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;
const {hashPassword,sha}=await import('../server/core.mjs');
const {default:account}=await import('../server/routes/account.mjs');
const {default:adminRoute}=await import('../server/routes/admin.mjs');
const {POLICY_VERSION}=await import('../server/legal.mjs');
const password='correct test password only!',hash=await hashPassword(password),admin=randomUUID(),referrer=randomUUID(),staff=randomUUID();
const adminToken='a'.repeat(64),refToken='b'.repeat(64),staffToken='c'.repeat(64);
process.env.SUPER_ADMIN_IDS=admin;
for(const [id,email,token] of [[admin,'super@example.invalid',adminToken],[referrer,'ref@example.invalid',refToken],[staff,'limited@example.invalid',staffToken]]){
 await pg.query("INSERT INTO app_users(id,email,password_hash,profile,email_verified_at,mfa_secret) VALUES($1,$2,$3,'{\"name\":\"Example User\"}',now(),'test')",[id,email,hash]);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[sha(token),id]);
}
await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"customers\"]',1,$2)",[staff,admin]);
let seq=0;
async function call(handler,{method='GET',query={},data,token=adminToken}={}){let status=200,body;await handler({method,query,body:data,headers:{origin:process.env.APP_ORIGIN,'content-type':'application/json','x-forwarded-for':`test-${++seq}`,cookie:token?`__Host-invemon-session=${token}`:''}},{setHeader(){},status(n){status=n;return this;},json(x){body=x;return this;}});return{status,body};}
const config=(revision,signupEnabled,referralEnabled,token=adminToken,signupAmount='1000.00',referralAmount='150.00')=>call(adminRoute,{method:'POST',token,data:{action:'promotion',operation:'configure',revision,signupEnabled,referralEnabled,signupAmount,referralAmount,currentPassword:password}});
const decide=(id,decision='approved',token=adminToken)=>call(adminRoute,{method:'POST',token,data:{action:'promotion',operation:'decide',id,decision,note:'Reviewed eligibility',currentPassword:password}});
const register=(email,referralCode='')=>call(account,{method:'POST',token:'',data:{action:'register',email,password,name:'New User',country:'United States',policyVersion:POLICY_VERSION,termsAccepted:true,privacyAcknowledged:true,riskAcknowledged:true,adultConfirmed:true,referralCode}});
let code,invitee;

test('program starts disabled, with explicit Super Admin permission and revision control',async()=>{
 let view=await call(adminRoute,{query:{view:'promotions'},token:staffToken});assert.equal(view.status,403);
 view=await call(adminRoute,{query:{view:'promotions'}});assert.equal(view.status,200);assert.equal(view.body.settings.signup_enabled,false);assert.equal(view.body.settings.referral_enabled,false);
 assert.equal((await config(1,true,true,staffToken)).status,403);
 assert.equal((await config(1,true,true)).status,200);
 assert.equal((await config(1,false,false)).status,409);
 assert.equal((await pg.query('SELECT count(*)::int n FROM promotion_setting_events')).rows[0].n,1);
});

test('verified referrer obtains stable code and invalid attribution rolls back registration',async()=>{
 let response=await call(account,{method:'POST',token:refToken,data:{action:'promotion-code'}});assert.equal(response.status,200);code=response.body.code;
 response=await call(account,{method:'POST',token:refToken,data:{action:'promotion-code'}});assert.equal(response.body.code,code);
 const bad=await register('invalid-ref@example.invalid',randomUUID());assert.equal(bad.status,400);
 assert.equal((await pg.query("SELECT count(*)::int n FROM app_users WHERE email='invalid-ref@example.invalid'")).rows[0].n,0);
 response=await register('new-promo@example.invalid',code);assert.equal(response.status,201);invitee=response.body.account.serverUserId;
 const row=(await pg.query('SELECT referrer_id FROM promotion_referrals WHERE invitee_id=$1',[invitee])).rows[0];assert.equal(row.referrer_id,referrer);
 const signup=(await pg.query("SELECT * FROM promotion_rewards WHERE subject_id=$1 AND kind='signup'",[invitee])).rows;assert.equal(signup.length,1);assert.equal(signup[0].amount_cents,100000);
 const emails=(await pg.query("SELECT user_id,payload FROM email_outbox WHERE type='promotion_reward_pending' AND payload->>'reference'=$1",[signup[0].id])).rows;
 assert.equal(emails.length,1);assert.equal(emails[0].user_id,invitee);assert.equal(emails[0].payload.amountCents,'100000');assert.equal(emails[0].payload.rewardKind,'signup');
 assert.equal((await pg.query('SELECT count(*)::int n FROM ledger_accounts WHERE user_id=$1',[invitee])).rows[0].n,0,'promotional eligibility does not create cash');
});

test('signup reward requires recipient verification and explicit admin approval',async()=>{
 const [reward]=(await pg.query("SELECT id FROM promotion_rewards WHERE user_id=$1 AND kind='signup'",[invitee])).rows;
 assert.equal((await decide(reward.id)).status,400);
 await pg.query('UPDATE app_users SET email_verified_at=now() WHERE id=$1',[invitee]);
 assert.equal((await decide(reward.id,'approved',staffToken)).status,403);
 assert.equal((await decide(reward.id)).status,200);assert.equal((await decide(reward.id)).status,200,'identical retry is idempotent');
 assert.equal((await decide(reward.id,'rejected')).status,409);
 assert.equal((await pg.query('SELECT count(*)::int n FROM promotion_decisions WHERE reward_id=$1',[reward.id])).rows[0].n,1);
 const notices=(await pg.query("SELECT user_id,type,payload FROM email_outbox WHERE payload->>'reference'=$1 ORDER BY type",[reward.id])).rows;
 assert.deepEqual(notices.map(n=>n.type),['promotion_reward_approved','promotion_reward_pending']);
 assert.ok(notices.every(n=>n.user_id===invitee&&n.payload.amountCents==='100000'&&!JSON.stringify(n.payload).includes('Reviewed eligibility')));
 assert.equal((await pg.query('SELECT count(*)::int n FROM ledger_accounts WHERE user_id=$1',[invitee])).rows[0].n,0,'approved promotional reward never becomes withdrawable ledger funds');
 await assert.rejects(pg.query("UPDATE promotion_decisions SET decision='rejected' WHERE reward_id=$1",[reward.id]),/immutable/);
});

test('only first production ledger credit creates one pending $150 reward for each party',async()=>{
 const request=randomUUID();await pg.query("INSERT INTO funding_requests(id,user_id,amount_usd,environment,provider_id,status) VALUES($1,$2,10.25,'production','123456','waiting')",[request,invitee]);
 assert.equal((await pg.query("SELECT count(*)::int n FROM promotion_rewards WHERE kind<>'signup'")).rows[0].n,0);
 await pg.query("SELECT reconcile_production_deposit($1,'456789','123456','finished',10.25,'test-provider-456789')",[request]);
 await pg.query("SELECT reconcile_production_deposit($1,'456789','123456','finished',10.25,'test-provider-456789')",[request]);
 const rewards=(await pg.query("SELECT id,kind,user_id,amount_cents,funding_id FROM promotion_rewards WHERE kind<>'signup' ORDER BY kind")).rows;
 assert.equal(rewards.length,2);assert.deepEqual(new Set(rewards.map(r=>r.user_id)),new Set([referrer,invitee]));assert.ok(rewards.every(r=>r.amount_cents===15000&&r.funding_id===request));
 const emails=(await pg.query("SELECT user_id,payload FROM email_outbox WHERE type='promotion_reward_pending' AND payload->>'reference'=ANY($1::text[])",[rewards.map(r=>r.id)])).rows;
 assert.equal(emails.length,2);for(const reward of rewards){const mail=emails.find(e=>e.user_id===reward.user_id);assert.equal(mail.payload.reference,reward.id);assert.equal(mail.payload.amountCents,'15000');assert.equal(mail.payload.rewardKind,reward.kind);assert.deepEqual(Object.keys(mail.payload).sort(),['amountCents','occurredAt','reference','rewardKind']);}
 assert.equal((await pg.query('SELECT count(*)::int n FROM promotion_decisions WHERE reward_id=ANY($1::uuid[])',[rewards.map(r=>r.id)])).rows[0].n,0);
 const second=randomUUID();await pg.query("INSERT INTO funding_requests(id,user_id,amount_usd,environment,provider_id,status) VALUES($1,$2,15,'production','123457','waiting')",[second,invitee]);
 await pg.query("SELECT reconcile_production_deposit($1,'456780','123457','finished',15,'test-provider-456780')",[second]);
 assert.equal((await pg.query("SELECT count(*)::int n FROM promotion_rewards WHERE kind<>'signup'")).rows[0].n,2);
 const refReward=rewards.find(r=>r.user_id===referrer);assert.equal((await decide(refReward.id)).status,200);
 const overview=await call(account,{query:{view:'promotions'},token:refToken});assert.equal(overview.status,200);assert.equal(overview.body.balanceCents,'15000');
 assert.equal((await pg.query('SELECT count(*)::int n FROM ledger_accounts WHERE user_id=$1',[referrer])).rows[0].n,0,'referral approval did not mint cash');
});

test('refunded deposits cannot be approved; disabled settings prevent new awards',async()=>{
 const reward=(await pg.query("SELECT id,funding_id FROM promotion_rewards WHERE kind='invitee'")).rows[0];
 await pg.query("UPDATE funding_requests SET provider_status='refunded' WHERE id=$1",[reward.funding_id]);
 assert.equal((await decide(reward.id)).status,400);
 assert.equal((await decide(reward.id,'rejected')).status,200);
 const rejection=(await pg.query("SELECT user_id,payload FROM email_outbox WHERE type='promotion_reward_rejected' AND payload->>'reference'=$1",[reward.id])).rows;
 assert.equal(rejection.length,1);assert.equal(rejection[0].user_id,invitee);assert.equal(rejection[0].payload.amountCents,'15000');
 assert.equal((await config(2,false,false)).status,200);
 const newUser=await register('disabled-promo@example.invalid');assert.equal(newUser.status,201);
 assert.equal((await pg.query('SELECT count(*)::int n FROM promotion_rewards WHERE user_id=$1',[newUser.body.account.serverUserId])).rows[0].n,0);
 assert.equal((await register('disabled-ref@example.invalid',code)).status,400);
});

test('Super Admin can edit both amounts, and settings are audited and validated',async()=>{
 for(const [signupAmount,referralAmount] of [['0','150'],['1000000.01','150'],['10.001','150'],['10','150.01'],['10','0'],['1e3','2'],[100,'2']])
  assert.equal((await config(3,true,true,adminToken,signupAmount,referralAmount)).status,400);
 assert.equal((await config(3,true,true,staffToken,'2500.25','120.40')).status,403);
 assert.equal((await config(3,true,true,adminToken,'2500.25','120.40')).status,200);
 const result=await call(adminRoute,{query:{view:'promotions'}});assert.equal(result.body.settings.signup_amount_cents,'250025');assert.equal(result.body.settings.referral_amount_cents,'12040');
 const settings=(await pg.query('SELECT * FROM promotion_setting_events WHERE revision=4')).rows[0];assert.equal(settings.actor_id,admin);assert.equal(settings.signup_amount_cents,250025);assert.equal(settings.referral_amount_cents,12040);
 assert.equal((await config(3,false,false,adminToken,'1','1')).status,409,'stale edits cannot overwrite newer settings');
});

test('edited amounts are captured at signup and first deposit without rewriting existing rewards',async()=>{
 const result=await register('edited-promo@example.invalid',code);assert.equal(result.status,201);const id=result.body.account.serverUserId;
 const signupReward=(await pg.query("SELECT id,amount_cents FROM promotion_rewards WHERE kind='signup' AND user_id=$1",[id])).rows[0];assert.equal(signupReward.amount_cents,250025);
 assert.equal((await pg.query("SELECT payload->>'amountCents' amount FROM email_outbox WHERE type='promotion_reward_pending' AND payload->>'reference'=$1",[signupReward.id])).rows[0].amount,'250025');
 const request=randomUUID();await pg.query("INSERT INTO funding_requests(id,user_id,amount_usd,environment,provider_id,status) VALUES($1,$2,5,'production','555555','waiting')",[request,id]);
 await pg.query("SELECT reconcile_production_deposit($1,'666666','555555','finished',5,'test-provider-666666')",[request]);
 const referralRewards=(await pg.query("SELECT amount_cents FROM promotion_rewards WHERE subject_id=$1 AND kind<>'signup'",[id])).rows;assert.equal(referralRewards.length,2);assert.ok(referralRewards.every(r=>r.amount_cents===12040));
 assert.equal((await config(4,false,true,adminToken,'1.00','1.01')).status,200);
 const still=(await pg.query('SELECT kind,amount_cents FROM promotion_rewards WHERE subject_id=$1',[id])).rows;
 assert.equal(still.find(r=>r.kind==='signup').amount_cents,250025);assert.ok(still.filter(r=>r.kind!=='signup').every(r=>r.amount_cents===12040));
 const newUser=await register('signup-disabled-referral-on@example.invalid',code);assert.equal(newUser.status,201);
 assert.equal((await pg.query("SELECT count(*)::int AS n FROM promotion_rewards WHERE user_id=$1 AND kind='signup'",[newUser.body.account.serverUserId])).rows[0].n,0);
 assert.equal((await pg.query('SELECT count(*)::int AS n FROM promotion_referrals WHERE invitee_id=$1',[newUser.body.account.serverUserId])).rows[0].n,1);
});

test('referral amount is captured at first credited deposit, not at signup',async()=>{
 const result=await register('changed-before-deposit@example.invalid',code);assert.equal(result.status,201);const id=result.body.account.serverUserId;
 assert.equal((await config(5,true,true,adminToken,'20.25','75.55')).status,200);
 const request=randomUUID();await pg.query("INSERT INTO funding_requests(id,user_id,amount_usd,environment,provider_id,status) VALUES($1,$2,1,'production','555556','waiting')",[request,id]);
 await pg.query("SELECT reconcile_production_deposit($1,'666667','555556','finished',1,'test-provider-666667')",[request]);
 const rewards=(await pg.query("SELECT amount_cents FROM promotion_rewards WHERE subject_id=$1 AND kind<>'signup'",[id])).rows;assert.equal(rewards.length,2);assert.ok(rewards.every(r=>r.amount_cents===7555));
});

test('outbox failure rolls back signup, deposit credit and decisions',async()=>{
 // NOT VALID permits existing notices but fails subsequent inserts.
 await pg.exec("ALTER TABLE email_outbox ADD CONSTRAINT test_block_promotion_pending CHECK (type<>'promotion_reward_pending') NOT VALID");
 try {
  const result=await register('rollback-promo@example.invalid');assert.equal(result.status,500);
  assert.equal((await pg.query("SELECT count(*)::int n FROM app_users WHERE email='rollback-promo@example.invalid'")).rows[0].n,0);
  const id=randomUUID(),request=randomUUID();
  await pg.query("INSERT INTO app_users(id,email,password_hash,profile) VALUES($1,'rollback-deposit@example.invalid','unused','{}')",[id]);
  await pg.query('INSERT INTO promotion_referrals(invitee_id,referrer_id) VALUES($1,$2)',[id,referrer]);
  await pg.query("INSERT INTO funding_requests(id,user_id,amount_usd,environment,provider_id,status) VALUES($1,$2,3,'production','876543','waiting')",[request,id]);
  await assert.rejects(pg.query("SELECT reconcile_production_deposit($1,'876544','876543','finished',3,'rollback-email-test')",[request]));
  assert.equal((await pg.query('SELECT credited_journal_id FROM funding_requests WHERE id=$1',[request])).rows[0].credited_journal_id,null);
  assert.equal((await pg.query('SELECT first_deposit_id FROM promotion_referrals WHERE invitee_id=$1',[id])).rows[0].first_deposit_id,null);
  assert.equal((await pg.query('SELECT count(*)::int n FROM promotion_rewards WHERE subject_id=$1',[id])).rows[0].n,0);
 } finally {await pg.exec('ALTER TABLE email_outbox DROP CONSTRAINT test_block_promotion_pending');}
 const reward=(await pg.query("SELECT r.id FROM promotion_rewards r WHERE r.kind='signup' AND NOT EXISTS (SELECT 1 FROM promotion_decisions d WHERE d.reward_id=r.id) LIMIT 1")).rows[0];
 await pg.exec("ALTER TABLE email_outbox ADD CONSTRAINT test_block_promotion_rejected CHECK (type<>'promotion_reward_rejected') NOT VALID");
 try {
  await assert.rejects(pg.query("SELECT promotion_decide($1,$2,'rejected','Reviewed eligibility')",[reward.id,admin]));
  assert.equal((await pg.query('SELECT count(*)::int n FROM promotion_decisions WHERE reward_id=$1',[reward.id])).rows[0].n,0);
 } finally {await pg.exec('ALTER TABLE email_outbox DROP CONSTRAINT test_block_promotion_rejected');}
});

test('Super Admin can search and page pending and decided rewards without skipping tied timestamps',async()=>{
 await pg.query("INSERT INTO app_users(id,email,password_hash,email_verified_at) SELECT gen_random_uuid(),'queue-reward-'||n||'@example.invalid',$1,now() FROM generate_series(1,105)n",[hash]);
 await pg.query("INSERT INTO promotion_rewards(kind,subject_id,user_id,amount_cents) SELECT 'signup',id,id,100000 FROM app_users WHERE email LIKE 'queue-reward-%@example.invalid'");
 const query={view:'promotions',status:'pending',search:'queue-reward-'};
 const first=await call(adminRoute,{query});assert.equal(first.status,200);assert.equal(first.body.rewards.length,100);assert.ok(first.body.nextCursor);
 const cursor=first.body.nextCursor;assert.equal((await decide(cursor,'rejected')).status,200);
 const second=await call(adminRoute,{query:{...query,before:cursor}});assert.equal(second.status,200);assert.equal(second.body.rewards.length,5);assert.equal(second.body.nextCursor,null);
 assert.equal(new Set([...first.body.rewards,...second.body.rewards].map(r=>r.id)).size,105);
 const rejected=await call(adminRoute,{query:{...query,status:'rejected'}});assert.deepEqual(rejected.body.rewards.map(r=>r.id),[cursor]);
 assert.equal((await call(adminRoute,{query:{...query,before:'bad'}})).status,400);
 assert.equal((await call(adminRoute,{query:{...query,status:'paid'}})).status,400);
 assert.equal((await call(adminRoute,{query,token:staffToken})).status,403);
});
