import policyBundle from '../shared/legal-policies.json' with {type:'json'};
import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const pg = new PGlite();after(()=>pg.close());
for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL('../db/'+file,import.meta.url),'utf8'));
function query(text, values=[]) {
 return { text, values, then(resolve,reject) { return pg.query(text,values).then(result=>result.rows).then(resolve,reject); } };
}
function sql(parts,...values){return query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values);}
sql.transaction=async statements=>pg.transaction(async tx=>{const results=[];for(const s of statements)results.push((await tx.query(s.text,s.values)).rows);return results;});
// These fixtures exercise generic account behaviour; keep the promotional
// bonus off so accounts stay ledger-free (bonus retention is covered by
// tests/promotions.test.mjs).
await pg.query("UPDATE promotion_settings SET signup_enabled=false,referral_enabled=false,revision=2");
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test-only';process.env.APP_ORIGIN='https://invemon.example';process.env.NODE_ENV='production';
const {default:auth}=await import('../server/routes/account.mjs');
const {default:workspace}=await import('../server/routes/workspace.mjs');
const {default:paperAccount}=await import('../server/routes/paper-account.mjs');
async function call(handler,{method='POST',data,cookie,origin='https://invemon.example',ip='1.2.3.4'}={}){
 const headers={};let status=200,value;
 await handler({method,body:data,headers:{origin,cookie,'content-type':'application/json','x-forwarded-for':ip}},{setHeader(k,v){headers[k.toLowerCase()]=v;},status(s){status=s;return this;},json(v){value=v;return this;}});
 return {status,value,headers,cookie:headers['set-cookie']?.split(';')[0]};
}
async function loginWithEmailOtp(email,password,ip='email-otp-test'){
 const originalFetch=globalThis.fetch,oldApi=process.env.RESEND_API_KEY,oldFrom=process.env.EMAIL_FROM;
 let code='';process.env.RESEND_API_KEY='test-resend-key';process.env.EMAIL_FROM='Invenmon <no-reply@invenmon.example>';
 globalThis.fetch=async(url,options)=>{assert.equal(url,'https://api.resend.com/emails');const body=JSON.parse(options.body);if(body.subject==='Your Invenmon sign-in code')code=body.text.match(/Sign-in code: (\d{6})/)?.[1]||'';return{ok:true,json:async()=>({id:'test-email-id'})};};
 try{
  await pg.query('UPDATE app_users SET email_verified_at=now() WHERE email=$1',[email]);
  const first=await call(auth,{ip,data:{action:'login',email,password}});assert.equal(first.status,200);assert.equal(first.value.emailOtpRequired,true);assert.equal(first.cookie,undefined);assert.match(code,/^\d{6}$/);
  const verified=await call(auth,{ip:`${ip}-verify`,data:{action:'login',email,password,emailCode:code}});assert.equal(verified.status,200);assert.ok(verified.cookie);
  assert.equal((await pg.query('SELECT * FROM email_login_codes WHERE user_id=(SELECT id FROM app_users WHERE email=$1)',[email])).rows.length,0,'successful OTP is consumed');
  const replay=await call(auth,{ip:`${ip}-replay`,data:{action:'login',email,password,emailCode:code}});assert.equal(replay.status,401,'a sign-in OTP cannot be reused');return{first,verified,code};
 }finally{globalThis.fetch=originalFetch;if(oldApi===undefined)delete process.env.RESEND_API_KEY;else process.env.RESEND_API_KEY=oldApi;if(oldFrom===undefined)delete process.env.EMAIL_FROM;else process.env.EMAIL_FROM=oldFrom;}
}
const registration={action:'register',policyVersion:policyBundle.version,termsAccepted:true,privacyAcknowledged:true,riskAcknowledged:true,adultConfirmed:true,email:'owner@example.com',password:'a long unique password!',name:'Owner',country:'United States',risk:'Growth',address:{line1:'123 Test Street',line2:'Unit 2',city:'Newark',region:'New Jersey',postalCode:'07102',country:'United States',verified:true,lat:99}};
let owner,other;
test('same-origin guard and unauthenticated workspace access',async()=>{
 assert.equal((await call(auth,{data:registration,origin:'https://attacker.example'})).status,403);
 assert.equal((await call(workspace,{method:'GET'})).status,401);
 assert.equal((await call(auth,{method:'DELETE'})).status,405);
});
test('registration derives password and issues secure opaque session; session never exposes hashes',async()=>{
 owner=await call(auth,{data:registration});assert.equal(owner.status,201);assert.equal((await pg.query("SELECT * FROM email_outbox WHERE type='welcome'")).rows.length,1);assert.match(owner.headers['set-cookie'],/__Host-invemon-session=.*HttpOnly; SameSite=Lax; Path=.*Secure/);
 const stored=(await pg.query('SELECT * FROM app_users')).rows[0];assert.match(stored.password_hash,/^scrypt:/);assert.notEqual(stored.password_hash,registration.password);assert.equal(stored.profile.address.line1,'123 Test Street');assert.equal(stored.profile.address.verified,undefined);assert.equal(stored.profile.address.lat,undefined);
 assert.equal(owner.value.account.emailVerified,false);assert.equal('passwordHash' in owner.value.account,false);
 const session=await call(auth,{method:'GET',cookie:owner.cookie});assert.equal(session.value.account.email,registration.email);assert.equal(session.headers['cache-control'],'no-store');
 assert.equal((await call(auth,{data:{action:'login',email:registration.email,password:'wrong'}})).status,401);
 assert.equal((await call(auth,{data:{action:'login',email:'unknown@example.com',password:'wrong'}})).status,401);
 other=await call(auth,{data:{...registration,email:'other@example.com'}});assert.equal(other.status,201);
});
test('account role hints come only from server configuration, not profile metadata',async()=>{
 const id=owner.value.account.serverUserId;
 await pg.query(`UPDATE app_users SET profile=profile || '{"adminRole":"super_admin"}'::jsonb WHERE id=$1`,[id]);
 assert.equal((await call(auth,{method:'GET',cookie:owner.cookie})).value.account.adminRole,null);
 process.env.FUNDING_ADMIN_IDS=id;
 assert.equal((await call(auth,{method:'GET',cookie:owner.cookie})).value.account.adminRole,'admin');
 process.env.SUPER_ADMIN_IDS=id;
 try{
  const response=await call(auth,{method:'GET',cookie:owner.cookie});
  assert.equal(response.value.account.adminRole,'super_admin');
  assert.equal(response.value.account.emailVerified,false);
 }finally{delete process.env.SUPER_ADMIN_IDS;delete process.env.FUNDING_ADMIN_IDS;}
});
const snapshot={schemaVersion:3,cash:123,holdings:[],goals:[],plans:[],activity:[],prefs:{}};
test('workspace persistence, ownership isolation, optimistic locking, invalid input',async()=>{
 let result=await call(workspace,{method:'PUT',cookie:owner.cookie,data:{snapshot,revision:0,userId:other.value.account.serverUserId}});assert.equal(result.status,200);assert.equal(result.value.revision,1);
 assert.equal((await call(workspace,{method:'GET',cookie:other.cookie})).value.workspace,null);
 result=await call(workspace,{method:'GET',cookie:owner.cookie});assert.equal(result.value.workspace.snapshot.cash,123);
 assert.equal((await call(workspace,{method:'PUT',cookie:owner.cookie,data:{snapshot,revision:0}})).status,409);
 assert.equal((await call(workspace,{method:'PUT',cookie:owner.cookie,data:{snapshot:{...snapshot,cash:-1},revision:1}})).status,400);
 result=await call(workspace,{method:'PUT',cookie:owner.cookie,data:{snapshot:{...snapshot,cash:100},revision:1}});assert.equal(result.value.revision,2);
});
test('paper trading cloud account is owner-scoped, validated and revision-protected',async()=>{
 const empty={version:1,startingCashCents:1_000_000,cashCents:1_000_000,positions:{},trades:[]};
 assert.equal((await call(paperAccount,{method:'GET'})).status,401);
 let result=await call(paperAccount,{method:'GET',cookie:owner.cookie});assert.equal(result.status,200);assert.equal(result.value.paperAccount,null);
 result=await call(paperAccount,{method:'PUT',cookie:owner.cookie,data:{revision:0,account:empty}});assert.equal(result.status,200);assert.equal(result.value.paperAccount.revision,1);
 assert.equal((await call(paperAccount,{method:'GET',cookie:other.cookie})).value.paperAccount,null);
 assert.equal((await call(paperAccount,{method:'PUT',cookie:owner.cookie,data:{revision:0,account:empty}})).status,409);
 assert.equal((await call(paperAccount,{method:'PUT',cookie:owner.cookie,data:{revision:1,account:{...empty,cashCents:-1}}})).status,400);
 result=await call(paperAccount,{method:'PUT',cookie:owner.cookie,data:{revision:1,account:{...empty,cashCents:999_000}}});assert.equal(result.status,200);assert.equal(result.value.paperAccount.revision,2);
});
test('profile allowlist prevents privilege injection, support and data export',async()=>{
 const updated=await call(auth,{cookie:owner.cookie,data:{action:'profile',name:'Updated Owner',risk:'Aggressive',role:'ADMIN',email:'hacker@example.com',emailVerified:true}});assert.equal(updated.value.account.email,registration.email);assert.equal(updated.value.account.risk,'Aggressive');assert.equal(updated.value.account.role,undefined);assert.equal(updated.value.account.emailVerified,false);
 assert.equal(updated.value.account.address.line1,'123 Test Street','ordinary profile saves preserve the address');
 const support=await call(auth,{cookie:owner.cookie,data:{action:'support',subject:'Test support',message:'Please help with this simulation.'}});assert.equal(support.status,201);
 const exported=await call(auth,{cookie:owner.cookie,data:{action:'export'}});assert.equal(exported.value.workspace.snapshot.cash,100);assert.equal(exported.value.paperTradingAccount.account.cashCents,999_000);assert.equal(exported.value.tickets.length,1);assert.equal(JSON.stringify(exported.value).includes('scrypt:'),false);
 assert.equal((await call(auth,{cookie:owner.cookie,data:{action:'send-money'}})).status,400);
});
test('security overview is owner-scoped and never exposes session tokens',async()=>{
 assert.equal((await call(auth,{data:{action:'security-overview'}})).status,401);
 const result=await call(auth,{cookie:owner.cookie,data:{action:'security-overview',userId:other.value.account.serverUserId}});
 assert.equal(result.status,200);assert.equal(result.value.sessionCount,1);assert.equal(result.value.sessions.length,1);assert.equal(result.value.sessions[0].current,true);
 assert.ok(result.value.events.some(entry=>entry.action==='profile.updated'));
 assert.equal(JSON.stringify(result.value).includes('token_hash'),false);assert.equal(JSON.stringify(result.value).includes(owner.cookie.split('=')[1]),false);
 const isolated=await call(auth,{cookie:other.cookie,data:{action:'security-overview'}});assert.equal(isolated.value.events.some(entry=>entry.action==='profile.updated'),false);
});
test('individual session revocation rejects other owners and revokes only the selected session',async()=>{
 const foreign=(await call(auth,{cookie:other.cookie,data:{action:'security-overview'}})).value.sessions[0].id;
 assert.match(foreign,/^[a-f0-9]{64}$/);
 assert.equal((await call(auth,{cookie:owner.cookie,data:{action:'revoke-session',sessionId:foreign}})).status,404);
 assert.equal((await call(auth,{cookie:owner.cookie,data:{action:'revoke-session',sessionId:'invalid'}})).status,400);
 const {verified:second}=await loginWithEmailOtp(registration.email,registration.password,'session-login');
 const overview=(await call(auth,{cookie:owner.cookie,data:{action:'security-overview'}})).value;
 const target=overview.sessions.find(s=>!s.current);assert.ok(target);
 const result=await call(auth,{cookie:owner.cookie,data:{action:'revoke-session',sessionId:target.id}});
 assert.equal(result.status,200);assert.equal(result.value.signedOut,false);
 assert.equal((await call(auth,{method:'GET',cookie:second.cookie})).value.account,null);
 assert.equal((await call(auth,{method:'GET',cookie:owner.cookie})).value.account.email,registration.email);
});
test('retained ledger records prevent automatic deletion with a useful error and preserve session',async()=>{
 await pg.exec("INSERT INTO ledger_assets VALUES('USD:BANK',2)");
 await pg.query("INSERT INTO ledger_accounts(id,asset,kind,user_id) VALUES($1,'USD:BANK','customer_liability',$2)",[crypto.randomUUID(),other.value.account.serverUserId]);
 const result=await call(auth,{cookie:other.cookie,data:{action:'delete',currentPassword:registration.password}});
 assert.equal(result.status,409);assert.match(result.value.error,/retained/);
 assert.equal((await call(auth,{method:'GET',cookie:other.cookie})).value.account.serverUserId,other.value.account.serverUserId);
});
test('password change does not ask for the old password and revokes every session',async()=>{
 assert.equal((await call(auth,{cookie:owner.cookie,data:{action:'password',password:'new long password!'}})).status,200);
 assert.equal((await call(workspace,{method:'GET',cookie:owner.cookie})).status,401);
 assert.equal((await call(auth,{data:{action:'login',email:registration.email,password:registration.password}})).status,401);
 owner=(await loginWithEmailOtp(registration.email,'new long password!','password-change-login')).verified;assert.equal(owner.status,200);
});
test('account deletion cascades data and revokes access; auth rate limiting',async()=>{
 assert.equal((await call(auth,{cookie:owner.cookie,data:{action:'delete',currentPassword:'new long password!'}})).status,200);
 assert.equal((await call(workspace,{method:'GET',cookie:owner.cookie})).status,401);
 assert.equal((await pg.query('SELECT * FROM activity_workspaces')).rows.length,0);
 assert.equal((await pg.query('SELECT * FROM support_requests')).rows.length,0);
 assert.equal((await pg.query('SELECT * FROM email_outbox WHERE user_id=$1',[owner.value.account.serverUserId])).rows.length,0);
 await pg.query("INSERT INTO app_rate_limits(key,hits,expires_at) SELECT key,100,expires_at FROM app_rate_limits LIMIT 1 ON CONFLICT(key) DO UPDATE SET hits=100");
 // Isolated IP, exhaust exactly the configured auth budget.
 for(let i=0;i<15;i++)await call(auth,{data:{action:'login',email:'x',password:''},ip:'9.9.9.9'});
 assert.equal((await call(auth,{data:{action:'login',email:'x',password:''},ip:'9.9.9.9'})).status,429);
});

test('password login quota follows normalized account email across IPs and includes unknown accounts',async()=>{
 const email='distributed-limit@example.invalid';
 for(let i=0;i<30;i++)assert.equal((await call(auth,{ip:`distributed-${i}`,data:{action:'login',email:i%2?email:email.toUpperCase(),password:'wrong password'}})).status,401);
 assert.equal((await call(auth,{ip:'distributed-31',data:{action:'login',email,password:'wrong password'}})).status,429);
 const independent=await call(auth,{ip:'independent-ip',data:{action:'login',email:'another-limit@example.invalid',password:'wrong password'}});assert.equal(independent.status,401);
 const knownEmail='known-login-limit@example.invalid';
 const registered=await call(auth,{ip:'known-register',data:{...registration,email:knownEmail}});assert.equal(registered.status,201);
 for(let i=0;i<30;i++)assert.equal((await call(auth,{ip:`known-source-${i}`,data:{action:'login',email:knownEmail,password:'wrong password'}})).status,401);
 assert.equal((await call(auth,{ip:'known-source-31',data:{action:'login',email:knownEmail,password:registration.password}})).status,429,'correct password does not reset an exhausted account quota');

});

test('residential address validation rejects partial and invalid addresses before creation',async()=>{
 for(const address of [{line1:'123 Test Street'},'bad',{line1:'123',city:'Newark',country:'US',postalCode:'x'.repeat(33)},{line1:'bad\naddress',city:'Newark',country:'US'}]){
  const result=await call(auth,{ip:'address-validation',data:{...registration,email:'bad-address@example.invalid',address}});assert.equal(result.status,400);
 }
 const result=await call(auth,{ip:'address-manual',data:{...registration,email:'flat-address@example.invalid',address:undefined,addressLine1:' 456 Manual Road ',addressCity:'Newark',addressRegion:'NJ',addressPostalCode:'07102'}});assert.equal(result.status,201);assert.equal(result.value.account.address.line1,'456 Manual Road');
 const nonUs=await call(auth,{ip:'address-non-us',data:{...registration,email:'non-us-address@example.invalid',country:'Canada',address:{line1:'10 Main Street',city:'Toronto',country:'Canada'}}});assert.equal(nonUs.status,400);
});

test('Turnstile protects password login, registration and Google challenge with server-side verification',async()=>{
 const originalFetch=globalThis.fetch,originalGoogle=process.env.GOOGLE_CLIENT_ID,oldResend=process.env.RESEND_API_KEY,oldFrom=process.env.EMAIL_FROM;
 process.env.TURNSTILE_ENABLED='true';process.env.TURNSTILE_SITE_KEY='site-public';process.env.TURNSTILE_SECRET_KEY='private-secret';process.env.GOOGLE_CLIENT_ID='test.apps.googleusercontent.com';process.env.RESEND_API_KEY='test-resend-key';process.env.EMAIL_FROM='Invenmon <no-reply@invenmon.example>';
 const used=new Set();let calls=0,loginCode='';
 globalThis.fetch=async (url,options)=>{
  if(url==='https://api.resend.com/emails'){const message=JSON.parse(options.body);loginCode=message.text.match(/Sign-in code: (\d{6})/)?.[1]||'';return{ok:true,json:async()=>({id:'test-email-id'})};}
  assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');const data=JSON.parse(options.body);assert.equal(data.secret,'private-secret');calls++;
  if(data.response==='outage')throw new Error('network unavailable');
  const replay=used.has(data.response);used.add(data.response);
  return {ok:true,json:async()=>({success:!replay&&data.response!=='invalid',action:data.response==='wrong-action'?'other':'auth',hostname:data.response==='wrong-host'?'evil.example':'invemon.example'})};
 };
 try{
  const cfg=await call(auth,{method:'GET'});assert.deepEqual(cfg.value.capabilities.turnstile,{status:'enabled',siteKey:'site-public'});assert.equal(JSON.stringify(cfg.value).includes('private-secret'),false);
  for(const action of ['login','register','google-challenge'])assert.equal((await call(auth,{ip:`captcha-missing-${action}`,data:{action}})).status,400);
  for(const token of ['invalid','wrong-action','wrong-host'])assert.equal((await call(auth,{ip:`captcha-${token}`,data:{action:'login',turnstileToken:token}})).status,400);
  assert.equal((await call(auth,{ip:'captcha-outage',data:{action:'register',turnstileToken:'outage'}})).status,503);
  const created=await call(auth,{ip:'captcha-register',data:{...registration,email:'turnstile@example.invalid',turnstileToken:'registration-token'}});assert.equal(created.status,201);
  assert.equal((await call(auth,{ip:'captcha-replay',data:{action:'login',email:'turnstile@example.invalid',password:registration.password,turnstileToken:'registration-token'}})).status,400);
  await pg.query("UPDATE app_users SET email_verified_at=now() WHERE email='turnstile@example.invalid'");
  const challenge=await call(auth,{ip:'captcha-login',data:{action:'login',email:'turnstile@example.invalid',password:registration.password,turnstileToken:'login-token'}});assert.equal(challenge.status,200);assert.equal(challenge.value.emailOtpRequired,true);assert.match(loginCode,/^\d{6}$/);
  const logged=await call(auth,{ip:'captcha-login-code',data:{action:'login',email:'turnstile@example.invalid',password:registration.password,emailCode:loginCode,turnstileToken:'login-code-token'}});assert.equal(logged.status,200);assert.ok(logged.cookie);
  assert.equal((await call(auth,{ip:'captcha-mfa',data:{action:'login',email:'turnstile@example.invalid',password:registration.password,code:'123456'}})).status,400);
  assert.equal((await call(auth,{ip:'captcha-resend',data:{action:'request-verification-email',email:'no@example.invalid'}})).status,400);
  const google=await call(auth,{ip:'captcha-google',data:{action:'google-challenge',turnstileToken:'google-token'}});assert.equal(google.status,200);assert.ok(google.value.nonce);
  delete process.env.TURNSTILE_SECRET_KEY;assert.equal((await call(auth,{method:'GET'})).value.capabilities.turnstile.status,'unavailable');assert.equal((await call(auth,{ip:'captcha-misconfig',data:{action:'login'}})).status,503);
  assert.ok(calls>=7);
 }finally{
  globalThis.fetch=originalFetch;delete process.env.TURNSTILE_ENABLED;delete process.env.TURNSTILE_SITE_KEY;delete process.env.TURNSTILE_SECRET_KEY;
  if(oldResend===undefined)delete process.env.RESEND_API_KEY;else process.env.RESEND_API_KEY=oldResend;if(oldFrom===undefined)delete process.env.EMAIL_FROM;else process.env.EMAIL_FROM=oldFrom;
  if(originalGoogle===undefined)delete process.env.GOOGLE_CLIENT_ID;else process.env.GOOGLE_CLIENT_ID=originalGoogle;
 }
});
