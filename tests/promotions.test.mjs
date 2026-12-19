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
const {default:activity}=await import('../server/routes/activity.mjs');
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
async function call(handler,{method='GET',query={},data,token=adminToken,url}={}){let status=200,body;await handler({method,query,url,body:data,headers:{origin:process.env.APP_ORIGIN,'content-type':'application/json','x-forwarded-for':`test-${++seq}`,cookie:token?`__Host-invemon-session=${token}`:''}},{setHeader(){},status(n){status=n;return this;},json(x){body=x;return this;}});return{status,body};}
const config=(revision,signupEnabled,referralEnabled,token=adminToken,signupAmount='1000.00',referralAmount='250.00')=>call(adminRoute,{method:'POST',token,data:{action:'promotion',operation:'configure',revision,signupEnabled,referralEnabled,signupAmount,referralAmount,currentPassword:password}});
const decide=(id,decision='approved',token=adminToken)=>call(adminRoute,{method:'POST',token,data:{action:'promotion',operation:'decide',id,decision,note:'Reviewed eligibility',currentPassword:password}});
const register=(email,referralCode='')=>call(account,{method:'POST',token:'',data:{action:'register',email,password,name:'New User',country:'United States',policyVersion:POLICY_VERSION,termsAccepted:true,privacyAcknowledged:true,riskAcknowledged:true,adultConfirmed:true,referralCode}});
const usd=async user=>(await pg.query("SELECT total_units,reserved_units,available_units FROM ledger_spendable_balances WHERE user_id=$1 AND asset='USD'",[user])).rows[0]||{total_units:'0',reserved_units:'0',available_units:'0'};
let code,invitee;

test('programs start active at $1,000 / $250 with Super Admin control and revision checks',async()=>{
 let view=await call(adminRoute,{query:{view:'promotions'},token:staffToken});assert.equal(view.status,403);
 view=await call(adminRoute,{query:{view:'promotions'}});assert.equal(view.status,200);
 assert.equal(view.body.settings.signup_enabled,true);assert.equal(view.body.settings.referral_enabled,true);
 assert.equal(view.body.settings.signup_amount_cents,'100000');assert.equal(view.body.settings.referral_amount_cents,'25000');
 assert.equal((await config(1,true,true,staffToken)).status,403);
 assert.equal((await config(1,false,false)).status,200);
 assert.equal((await config(1,true,true)).status,409);
 const settings=(await pg.query('SELECT signup_enabled,referral_enabled FROM promotion_settings')).rows[0];
 assert.equal(settings.signup_enabled,false);assert.equal(settings.referral_enabled,false);
 assert.equal((await pg.query('SELECT count(*)::int n FROM promotion_setting_events')).rows[0].n,1);
 assert.equal((await config(2,true,true)).status,200,'Super Admin can re-enable both programs later');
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
 // The welcome bonus is credited to the portfolio but locked until approval.
 const balance=await usd(invitee);assert.equal(balance.total_units,'100000');assert.equal(balance.available_units,'0');
 const credit=(await pg.query('SELECT r.reward_id,r.journal_id,j.posting_key FROM promotion_reward_credits r JOIN ledger_journals j ON j.id=r.journal_id WHERE r.user_id=$1',[invitee])).rows;
 assert.equal(credit.length,1,'signup bonus posts one ledger credit to the portfolio');
 assert.equal(credit[0].posting_key,`promotion-credit:${signup[0].id}`);
 const activityToken='e'.repeat(64);await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[sha(activityToken),invitee]);
 for(const url of ['/api/activity?category=transactions','/api/activity?view=inbox']){const result=await call(activity,{token:activityToken,url});assert.equal(result.status,200);const item=result.body.entries.find(e=>e.title==='Promotional bonus credited');assert.ok(item);assert.match(item.description,/review is complete/);assert.doesNotMatch(item.description,/admin/i);}
 assert.equal((await pg.query('SELECT count(*)::int n FROM fund_reservations WHERE user_id=$1',[invitee])).rows[0].n,0,'no reservation row is created for the bonus');
});

test('signup bonus requires recipient verification and explicit admin approval to unlock',async()=>{
 const [reward]=(await pg.query("SELECT id FROM promotion_rewards WHERE user_id=$1 AND kind='signup'",[invitee])).rows;
 assert.equal((await decide(reward.id)).status,400);
 await pg.query('UPDATE app_users SET email_verified_at=now() WHERE id=$1',[invitee]);
 assert.equal((await decide(reward.id,'approved',staffToken)).status,403);
 assert.equal((await decide(reward.id)).status,200);assert.equal((await decide(reward.id)).status,200,'identical retry is idempotent');
 assert.equal((await decide(reward.id,'rejected')).status,409,'a finalized approval cannot be re-decided');
 assert.equal((await pg.query('SELECT count(*)::int n FROM promotion_decisions WHERE reward_id=$1',[reward.id])).rows[0].n,1);
 const notices=(await pg.query("SELECT user_id,type,payload FROM email_outbox WHERE payload->>'reference'=$1 ORDER BY type",[reward.id])).rows;
 assert.deepEqual(notices.map(n=>n.type),['promotion_reward_approved','promotion_reward_pending']);
 assert.ok(notices.every(n=>n.user_id===invitee&&n.payload.amountCents==='100000'&&!JSON.stringify(n.payload).includes('Reviewed eligibility')));
 const balance=await usd(invitee);
 assert.equal(balance.total_units,'100000');assert.equal(balance.available_units,'100000','approval unlocks the credited bonus');
 assert.equal((await pg.query('SELECT count(*)::int n FROM ledger_journals WHERE evidence_ref=$1',[`promotion-credit:${reward.id}`])).rows[0].n,1,'credit is posted exactly once');
 await assert.rejects(pg.query("UPDATE promotion_decisions SET decision='rejected' WHERE reward_id=$1",[reward.id]),/immutable/);
});

test('first production deposit credits both parties $250 but keeps both rewards held for admin review',async()=>{
 const request=randomUUID();await pg.query("INSERT INTO funding_requests(id,user_id,amount_usd,environment,provider_id,status) VALUES($1,$2,10.25,'production','123456','waiting')",[request,invitee]);
 assert.equal((await pg.query("SELECT count(*)::int n FROM promotion_rewards WHERE kind<>'signup'")).rows[0].n,0);
 await pg.query("SELECT reconcile_production_deposit($1,'456789','123456','finished',10.25,'test-provider-456789')",[request]);
 await pg.query("SELECT reconcile_production_deposit($1,'456789','123456','finished',10.25,'test-provider-456789')",[request]);
 const rewards=(await pg.query("SELECT id,kind,user_id,amount_cents,funding_id FROM promotion_rewards WHERE kind<>'signup' ORDER BY kind")).rows;
 assert.equal(rewards.length,2);assert.deepEqual(new Set(rewards.map(r=>r.user_id)),new Set([referrer,invitee]));assert.ok(rewards.every(r=>r.amount_cents===25000&&r.funding_id===request));
 const emails=(await pg.query("SELECT user_id,payload FROM email_outbox WHERE type='promotion_reward_pending' AND payload->>'reference'=ANY($1::text[])",[rewards.map(r=>r.id)])).rows;
 assert.equal(emails.length,2);for(const reward of rewards){const mail=emails.find(e=>e.user_id===reward.user_id);assert.equal(mail.payload.reference,reward.id);assert.equal(mail.payload.amountCents,'25000');assert.equal(mail.payload.rewardKind,reward.kind);assert.deepEqual(Object.keys(mail.payload).sort(),['amountCents','occurredAt','reference','rewardKind']);}
 const decisions=(await pg.query('SELECT reward_id,decision,actor_id FROM promotion_decisions WHERE reward_id=ANY($1::uuid[])',[rewards.map(r=>r.id)])).rows;
 assert.equal(decisions.length,0,'new referral rewards await explicit Super Admin release');
 const referrerBalance=await usd(referrer);assert.equal(referrerBalance.total_units,'25000');
 assert.equal(referrerBalance.available_units,'0','pending referral credit is not spendable');
 const inviteeBalance=await usd(invitee);assert.equal(inviteeBalance.available_units,'101025','the approved signup bonus and settled deposit are available; the referral credit remains locked');
 const second=randomUUID();await pg.query("INSERT INTO funding_requests(id,user_id,amount_usd,environment,provider_id,status) VALUES($1,$2,15,'production','123457','waiting')",[second,invitee]);
 await pg.query("SELECT reconcile_production_deposit($1,'456780','123457','finished',15,'test-provider-456780')",[second]);
 assert.equal((await pg.query("SELECT count(*)::int n FROM promotion_rewards WHERE kind<>'signup'")).rows[0].n,2);
 const review=await call(adminRoute,{query:{view:'promotions',status:'pending',search:invitee}});assert.equal(review.status,200);
 for(const reward of rewards){const item=review.body.rewards.find(r=>r.id===reward.id);assert.ok(item);assert.equal(item.deposit_cents,'1025');assert.equal(item.referral_gross_cents,'50000');assert.equal(item.referral_unreversed_cents,'50000');assert.equal(item.referrer_invitees,'1');}
 assert.equal((await call(adminRoute,{query:{view:'promotions',status:'approved'},token:staffToken})).status,403);
 const extra=randomUUID();await pg.query("INSERT INTO app_users(id,email,password_hash) VALUES($1,'review-other@example.invalid',$2)",[extra,hash]);await pg.query('INSERT INTO promotion_referrals(invitee_id,referrer_id) VALUES($1,$2)',[extra,referrer]);
 await pg.query("UPDATE funding_requests SET settled_units=900719925474099312345 WHERE id=$1",[request]);
 const precision=await call(adminRoute,{query:{view:'promotions',status:'pending',search:invitee}});const exact=precision.body.rewards.find(r=>r.id===rewards[0].id);assert.equal(exact.deposit_cents,'900719925474099312345');assert.equal(exact.referrer_invitees,'2');
 await pg.query('UPDATE funding_requests SET settled_units=1025 WHERE id=$1',[request]);
 const overview=await call(account,{query:{view:'promotions'},token:refToken});assert.equal(overview.status,200);
 assert.equal(overview.body.balanceCents,'0');assert.equal(overview.body.withdrawableCents,'0');assert.equal(overview.body.lockedCents,'25000');
});

test('referral credit remains locked for trading and withdrawal until Super Admin approval',async()=>{
 process.env.WITHDRAWALS_ENABLED='true';const {POLICY_DIGEST}=await import('../server/legal.mjs');await pg.query("INSERT INTO legal_policy_bundles(version,digest,documents) VALUES($1,$2,'{}'::jsonb) ON CONFLICT(version) DO NOTHING",[POLICY_VERSION,POLICY_DIGEST]);await pg.query("INSERT INTO account_policy_acceptances(user_id,policy_version,policy_digest,terms_accepted,privacy_acknowledged,risk_acknowledged,adult_confirmed,source) VALUES($1,$2,$3,true,true,true,true,'account')",[referrer,POLICY_VERSION,POLICY_DIGEST]);
 const {default:withdrawals}=await import('../server/routes/withdrawals.mjs');
 const wcall=async(data,token)=>{let status=200,body;await withdrawals({method:'POST',body:data,headers:{cookie:`__Host-invemon-session=${token}`,origin:process.env.APP_ORIGIN,'content-type':'application/json','x-forwarded-for':`wd-${++seq}`}},{setHeader(){},status(n){status=n;return this;},json(v){body=v;return this;}});return{status,body};};
 // Save real USD bank destinations via the same API used by customers.
 process.env.WITHDRAWAL_ENCRYPTION_KEY='e'.repeat(64);
 const bank={action:'save-destination',kind:'ach',asset:'USD',label:'Test bank',holder:'Test Customer',bankName:'Test bank',routing:'021000021',account:'123456789',accountType:'checking',currentPassword:password};
 const saved=await wcall(bank,refToken);assert.equal(saved.status,201);
 const referrerReward=(await pg.query("SELECT id FROM promotion_rewards WHERE user_id=$1 AND kind='referrer' ORDER BY created_at DESC LIMIT 1",[referrer])).rows[0];assert.ok(referrerReward);
 const lockedRequest=await wcall({action:'request',id:saved.body.id,amount:'250.00',requestKey:randomUUID(),currentPassword:password},refToken);
 assert.equal(lockedRequest.status,409,'pending referral reward cannot be withdrawn');
 assert.equal((await usd(referrer)).available_units,'0','pending referral funds are held from trading and withdrawal');
 assert.equal((await decide(referrerReward.id)).status,200,'Super Admin approval releases referral USD');
 const result=await wcall({action:'request',id:saved.body.id,amount:'250.00',requestKey:randomUUID(),currentPassword:password},refToken);
 assert.equal(result.status,201,'referral credit can be requested without bonus approval');
 assert.equal(result.body.payoutInitiated,false,'withdrawal still needs admin review');
 assert.equal((await usd(referrer)).available_units,'0');
 // A brand-new signup bonus is credited but locked until approval.
 const fresh=await register('locked-bonus@example.invalid');assert.equal(fresh.status,201);
 const freshId=fresh.body.account.serverUserId,freshToken='d'.repeat(64);
 await pg.query("UPDATE app_users SET email_verified_at=now(),mfa_secret='test' WHERE id=$1",[freshId]);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[sha(freshToken),freshId]);
 assert.equal((await usd(freshId)).total_units,'100000');
 assert.equal((await usd(freshId)).available_units,'0','pending signup bonus stays out of the available balance');
 const locked=(await pg.query("SELECT r.id FROM promotion_rewards r WHERE r.user_id=$1 AND r.kind='signup' AND NOT EXISTS(SELECT 1 FROM promotion_decisions d WHERE d.reward_id=r.id)",[freshId])).rows[0];
 assert.ok(locked,'the signup bonus awaits Super Admin approval');
 const freshDestination=await wcall(bank,freshToken);assert.equal(freshDestination.status,201);
 const blocked=await wcall({action:'request',id:freshDestination.body.id,amount:'1000.00',requestKey:randomUUID(),currentPassword:password},freshToken);
 assert.equal(blocked.status,409,'authenticated user cannot reserve locked signup credit');
 assert.equal((await pg.query('SELECT count(*)::int n FROM withdrawal_requests WHERE user_id=$1',[freshId])).rows[0].n,0);
 assert.equal((await pg.query("SELECT count(*)::int n FROM fund_reservations r WHERE r.user_id=$1 AND r.purpose<>'withdrawal'",[freshId])).rows[0].n,0);
 assert.equal((await decide(locked.id)).status,200,'Super Admin unlocks the signup bonus');
 const unlocked=await wcall({action:'request',id:freshDestination.body.id,amount:'1000.00',requestKey:randomUUID(),currentPassword:password},freshToken);
 assert.equal(unlocked.status,201);assert.equal(unlocked.body.payoutInitiated,false,'bonus approval is separate from withdrawal approval');
 assert.equal((await pg.query('SELECT state FROM fund_reservation_states WHERE id=$1',[unlocked.body.id])).rows[0].state,'held');
});

test('refunded deposits block referral release and pending referral rejection reverses its credit',async()=>{
 const reward=(await pg.query("SELECT id,funding_id FROM promotion_rewards WHERE kind='invitee'")).rows[0];
 await pg.query("UPDATE funding_requests SET provider_status='refunded' WHERE id=$1",[reward.funding_id]);
 assert.equal((await decide(reward.id)).status,400,'a refunded qualifying deposit cannot be approved');
 const before=await usd(invitee);
 await pg.query("SELECT promotion_decide($1,$2,'rejected','Eligibility review failed')",[reward.id,admin]);
 const rejection=(await pg.query("SELECT user_id,payload FROM email_outbox WHERE type='promotion_reward_rejected' AND payload->>'reference'=$1",[reward.id])).rows;
 assert.equal(rejection.length,1);assert.equal(rejection[0].user_id,invitee);assert.equal(rejection[0].payload.amountCents,'25000');
 const after=await usd(invitee);
 assert.equal(BigInt(after.total_units),BigInt(before.total_units)-25000n,'rejection reverses the credited referral bonus');
 assert.equal((await pg.query("SELECT count(*)::int n FROM ledger_journals j JOIN promotion_reward_credits c ON c.journal_id=j.reverses WHERE c.reward_id=$1",[reward.id])).rows[0].n,1,'rejected reward has an immutable reversal journal');
 assert.equal((await pg.query('SELECT decision,actor_id FROM promotion_decisions WHERE reward_id=$1',[reward.id])).rows[0].actor_id,admin);
 assert.equal((await decide(reward.id,'rejected')).status,409,'reversal cannot repeat');
 // The immutable approval decision must not keep reporting a clawed-back
 // bonus as withdrawable in either the customer or admin view.
 const inviteeToken='f'.repeat(64);
 await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true) ON CONFLICT DO NOTHING",[sha(inviteeToken),invitee]);
 const after6=await call(account,{query:{view:'promotions'},token:inviteeToken});
 // The invitee's approved $1,000 signup bonus remains withdrawable; only the
 // clawed-back $250 referral credit must disappear from both totals.
 assert.equal(after6.body.withdrawableCents,'100000','a reversed referral credit is no longer withdrawable');
 assert.equal(after6.body.balanceCents,'100000');
 assert.equal(after6.body.rewards.find(r=>r.id===reward.id).reversed,true);
 const referrer6=await call(account,{query:{view:'promotions'},token:refToken});
 assert.equal(referrer6.body.withdrawableCents,'25000','the other party\'s credit is unaffected');
 const adminView=await call(adminRoute,{query:{view:'promotions',status:'rejected',search:''}});
 const reviewed=adminView.body.rewards.find(r=>r.id===reward.id);assert.equal(reviewed.reversed,true);assert.equal(reviewed.deposit_cents,'1025');assert.equal(reviewed.referral_gross_cents,'50000');assert.equal(reviewed.referral_unreversed_cents,'25000');assert.equal(reviewed.referrer_invitees,'2');
 assert.equal((await config(3,false,false)).status,200);
 const newUser=await register('disabled-promo@example.invalid');assert.equal(newUser.status,201);
 assert.equal((await pg.query('SELECT count(*)::int n FROM promotion_rewards WHERE user_id=$1',[newUser.body.account.serverUserId])).rows[0].n,0);
 assert.equal((await usd(newUser.body.account.serverUserId)).total_units,'0');
});
