import policyBundle from '../shared/legal-policies.json' with {type:'json'};
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const pg = new PGlite();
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

async function call(handler,{method='POST',data,cookie,origin='https://invemon.example',ip='1.2.3.4'}={}){
 const headers={};let status=200,value;
 await handler({method,body:data,headers:{origin,cookie,'content-type':'application/json','x-forwarded-for':ip}},{setHeader(k,v){headers[k.toLowerCase()]=v;},status(s){status=s;return this;},json(v){value=v;return this;}});
 return {status,value,headers,cookie:headers['set-cookie']?.split(';')[0]};
}
const {sha,checkPassword}=await import('../server/core.mjs');
const registration={action:'register',policyVersion:policyBundle.version,termsAccepted:true,privacyAcknowledged:true,riskAcknowledged:true,adultConfirmed:true,email:'links@example.com',password:'original long password!',name:'Link Owner'};
let owner, sent=[], deliveryStatus=200,loginOtp='';
const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,options)=>{ const body=JSON.parse(options.body);sent.push({url,body});if(body.subject==='Your Invenmon sign-in code')loginOtp=body.text.match(/Sign-in code: (\d{6})/)?.[1]||'';return {ok:deliveryStatus===200,json:async()=>({id:'test-email'})}; };
function lastToken(){return sent.at(-1).body.text.match(/token=([a-f0-9]{64})/)[1];}
async function otpLogin(email,password,ip){const challenge=await call(auth,{ip:`${ip}-challenge`,data:{action:'login',email,password}});assert.equal(challenge.status,200);assert.equal(challenge.value.emailOtpRequired,true);assert.match(loginOtp,/^\d{6}$/);return call(auth,{ip:`${ip}-code`,data:{action:'login',email,password,emailCode:loginOtp}});}
test('link requests fail closed when email is not configured',async()=>{
 delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;
 owner=await call(auth,{data:registration});assert.equal(owner.status,201);
 assert.equal((await call(auth,{data:{action:'request-reset',email:registration.email}})).status,503);
 process.env.RESEND_API_KEY='test-only';process.env.EMAIL_FROM='Invemon <no-reply@example.com>';
});
test('signup automatically sends a single-use verification link; failed delivery preserves signup',async()=>{
 const email='signup-verify@example.com';
 const result=await call(auth,{ip:'signup-auto',data:{...registration,email}});
 assert.equal(result.status,201);assert.equal(result.value.account.emailVerified,false);
assert.equal(sent.at(-1).body.subject,'Verify your Invenmon email');
 assert.deepEqual(sent.at(-1).body.to,[email]);
 const token=lastToken();
 assert.ok(sent.at(-1).body.text.includes('https://invemon.example/#verify?token='));
 // Signup no longer issues a session while verification is required; the
 // account can only be reached after verifying and signing in.
 assert.equal(result.cookie,undefined);
 assert.equal((await call(auth,{ip:'unverified-login',data:{action:'login',email,password:registration.password}})).status,403);
 assert.equal((await call(auth,{data:{action:'verify-email',token}})).status,200);
 assert.equal((await call(auth,{data:{action:'verify-email',token}})).status,400);
 const codeRequest=await call(auth,{ip:'verified-login',data:{action:'login',email,password:registration.password}});
 assert.equal(codeRequest.status,200);assert.equal(codeRequest.value.emailOtpRequired,true);assert.equal(codeRequest.value.mfaRequired,undefined);assert.equal(codeRequest.cookie,undefined);
 assert.match(loginOtp,/^\d{6}$/);assert.equal(sent.at(-1).body.subject,'Your Invenmon sign-in code');assert.deepEqual(sent.at(-1).body.to,[email]);
 const signedIn=await call(auth,{ip:'verified-login-code',data:{action:'login',email,password:registration.password,emailCode:loginOtp}});
 assert.equal(signedIn.status,200);assert.equal(signedIn.value.account.emailVerified,true);assert.ok(signedIn.cookie);
 deliveryStatus=500;
 try {
  const failed=await call(auth,{ip:'signup-email-failed',data:{...registration,email:'signup-failed@example.com'}});
  assert.equal(failed.status,201);assert.equal(failed.cookie,undefined);
  assert.equal((await call(auth,{ip:'failed-login',data:{action:'login',email:'signup-failed@example.com',password:registration.password}})).status,403);
  const retained=(await pg.query('SELECT * FROM account_action_tokens WHERE user_id=$1',[failed.value.account.serverUserId])).rows;assert.equal(retained.length,1);assert.equal(retained[0].token_hash,sha(lastToken()));assert.equal(JSON.stringify(retained).includes(lastToken()),false);
 }finally{deliveryStatus=200;}
});
test('public verification resend is generic, sends only verification, and recovers an unverified account',async()=>{
 const email='signup-failed@example.com';await pg.exec('DELETE FROM app_rate_limits');
 const before=sent.length;
 const result=await call(auth,{ip:'resend-known',data:{action:'request-verification-email',email}});
 assert.equal(result.status,200);assert.equal(sent.length,before+1);assert.equal(sent.at(-1).body.subject,'Verify your Invenmon email');assert.deepEqual(sent.at(-1).body.to,[email]);
 const token=lastToken();const account=(await pg.query('SELECT id FROM app_users WHERE email=$1',[email])).rows[0];const metadata=(await pg.query("SELECT action FROM security_events WHERE user_id=$1 AND action LIKE 'account.link.verify.%'",[account.id])).rows;assert.ok(metadata.some(e=>e.action==='account.link.verify.provider_accepted'));assert.ok(metadata.some(e=>e.action==='account.link.verify.unconfirmed'));assert.equal(JSON.stringify(metadata).includes(token),false);assert.equal((await call(auth,{data:{action:'verify-email',token}})).status,200);
 const resendLogin=await call(auth,{ip:'resend-login',data:{action:'login',email,password:registration.password}});
 assert.equal(resendLogin.status,200);assert.equal(resendLogin.value.emailOtpRequired,true);assert.match(loginOtp,/^\d{6}$/);
 const resendSession=await call(auth,{ip:'resend-login-code',data:{action:'login',email,password:registration.password,emailCode:loginOtp}});assert.equal(resendSession.status,200);assert.ok(resendSession.cookie);
 const afterLogin=sent.length;const verified=await call(auth,{ip:'resend-verified',data:{action:'request-verification-email',email}}), unknown=await call(auth,{ip:'resend-unknown',data:{action:'request-verification-email',email:'nobody@example.com'}});
 assert.deepEqual(verified.value,unknown.value);assert.equal(sent.length,afterLogin);
 assert.equal((await call(auth,{origin:'https://evil.example',data:{action:'request-verification-email',email}})).status,403);
});
test('reset response is generic, origin protected; only hashes stored; new links supersede old',async()=>{
 assert.equal((await call(auth,{origin:'https://evil.example',data:{action:'request-reset',email:registration.email}})).status,403);
 const known=await call(auth,{ip:'2',data:{action:'request-reset',email:registration.email}});const old=lastToken();
 const count=sent.length;
 const unknown=await call(auth,{ip:'3',data:{action:'request-reset',email:'unknown@example.com'}});
 assert.deepEqual(known.value,unknown.value);assert.equal(sent.length,count);
 const row=(await pg.query("SELECT * FROM account_action_tokens WHERE purpose='reset'")).rows[0];
 assert.equal(row.token_hash,sha(old));assert.equal(JSON.stringify(row).includes(old),false);
 await call(auth,{ip:'4',data:{action:'request-reset',email:registration.email}});
 assert.notEqual(lastToken(),old);
 assert.equal((await call(auth,{data:{action:'reset-password',token:old,password:'replacement long password!'}})).status,400);
});
test('reset is atomic and single use, revokes sessions, does not verify ownership',async()=>{
 const raw=lastToken();
 const attempts=await Promise.all([1,2].map(i=>call(auth,{ip:`reset${i}`,data:{action:'reset-password',token:raw,password:'replacement long password!'}})));
 assert.deepEqual(attempts.map(r=>r.status).sort(),[200,400]);
 assert.equal((await pg.query("SELECT count(*) FROM email_outbox WHERE type='password_changed'")).rows[0].count,1);
 assert.equal((await pg.query("SELECT count(*) FROM security_events WHERE action='password.reset'")).rows[0].count,1);
 assert.equal((await pg.query('SELECT * FROM app_sessions WHERE user_id=$1',[owner.value.account.serverUserId])).rows.length,0);
 const user=(await pg.query('SELECT * FROM app_users WHERE email=$1',[registration.email])).rows[0];
 assert.equal(await checkPassword('replacement long password!',user.password_hash),true);
 if(user.email_verified_at===null){
  // Unverified accounts stay blocked at sign-in; a reset does not prove inbox ownership.
  assert.equal((await call(auth,{ip:'login-new',data:{action:'login',email:registration.email,password:'replacement long password!'}})).status,403);
  await pg.query('UPDATE app_users SET email_verified_at=now() WHERE id=$1',[user.id]);
 }else assert.equal(user.email_verified_at instanceof Date,true);
 owner=await otpLogin(registration.email,'replacement long password!','login-new-verified');assert.equal(owner.status,200);
});
test('authenticated verification action requires a session and verified accounts do not receive another link',async()=>{
 // No session is issued before verification, so the resend action is
 // unreachable until the visitor signs in after verifying the address.
 assert.equal((await call(auth,{ip:'verify-no-session',data:{action:'request-verification'}})).status,401);
 assert.equal((await call(auth,{ip:'verify-no-session-2',data:{action:'security-overview'}})).status,401);
 const user=(await pg.query('SELECT id,email_verified_at FROM app_users WHERE email=$1',[registration.email])).rows[0];
 assert.ok(user.email_verified_at instanceof Date,'this fixture is already verified by the previous test');
 assert.equal((await call(auth,{cookie:owner.cookie,ip:'verify',data:{action:'request-verification'}})).status,200);
 assert.deepEqual(sent.at(-1).body.to,[registration.email]);
});
test('expired tokens fail; unconfirmed provider response keeps the hash and email-scoped throttle is enforced',async()=>{
 const id=owner.value.account.serverUserId,raw='b'.repeat(64);
 await pg.query("INSERT INTO account_action_tokens(user_id,purpose,token_hash,expires_at) VALUES ($1,'reset',$2,now()-interval '1 minute')",[id,sha(raw)]);
 assert.equal((await call(auth,{data:{action:'reset-password',token:raw,password:'expired long password!'}})).status,400);
 deliveryStatus=500;
 const response=await call(auth,{ip:'failure',data:{action:'request-reset',email:registration.email}});assert.equal(response.status,200);
 assert.equal((await pg.query("SELECT token_hash FROM account_action_tokens WHERE user_id=$1 AND purpose='reset'",[id])).rows[0].token_hash,sha(lastToken()));
 assert.equal((await call(auth,{ip:'fourth-ip',data:{action:'request-reset',email:registration.email}})).status,429);
 globalThis.fetch=originalFetch;
});

test('internal delivery outcome reports rejection while public responses stay generic',async()=>{
 globalThis.fetch=async()=>({ok:false});
 try{const {requestAccountLink}=await import('../server/account-links.mjs');
 await pg.exec('DELETE FROM app_rate_limits');
 const result=await requestAccountLink({headers:{'x-forwarded-for':'internal-delivery'}},'reset',registration.email);
 assert.deepEqual(result,{accepted:false});
 }finally{globalThis.fetch=originalFetch;}
});

test('reset notification failure rolls back token consumption, password and session revocation',async()=>{
 const id=owner.value.account.serverUserId,raw='e'.repeat(64),before=(await pg.query('SELECT password_hash FROM app_users WHERE id=$1',[id])).rows[0].password_hash;
 await pg.query("INSERT INTO account_action_tokens(user_id,purpose,token_hash,expires_at) VALUES($1,'reset',$2,now()+interval '5 minutes') ON CONFLICT(user_id,purpose) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at",[id,sha(raw)]);
 await pg.exec("CREATE FUNCTION fail_reset_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'queue failed'; END; $$;CREATE TRIGGER fail_reset_notice BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION fail_reset_notice()");
 try{const result=await call(auth,{ip:'rollback-reset',data:{action:'reset-password',token:raw,password:'Rollback password reset only!'}});assert.equal(result.status,500);}
 finally{await pg.exec('DROP TRIGGER fail_reset_notice ON email_outbox');}
 assert.equal((await pg.query('SELECT password_hash FROM app_users WHERE id=$1',[id])).rows[0].password_hash,before);
 assert.equal((await pg.query('SELECT count(*) FROM account_action_tokens WHERE token_hash=$1',[sha(raw)])).rows[0].count,1);
 assert.equal((await pg.query("SELECT count(*) FROM security_events WHERE action='password.reset'")).rows[0].count,1);
});

test('unconfirmed sends preserve possibly delivered links without resurrecting consumed or superseded tokens',async()=>{
 const {randomUUID}=await import('node:crypto');const {requestAccountLink,consumeAccountLink}=await import('../server/account-links.mjs');
 const id=randomUUID(),email='uncertain-links@example.invalid';await pg.query('INSERT INTO app_users(id,email,password_hash) VALUES($1,$2,$3)',[id,email,'unused']);
 await pg.exec('DELETE FROM app_rate_limits');
 let release,started;const wait=new Promise(resolve=>{release=resolve});const received=new Promise(resolve=>{started=resolve});let raw;
 globalThis.fetch=async(_url,options)=>{raw=JSON.parse(options.body).text.match(/token=([a-f0-9]{64})/)[1];started();await wait;throw new Error('provider timed out');};
 const first=requestAccountLink({headers:{'x-forwarded-for':'uncertain-a'}},'verify',email);await received;
 // Simulate the provider delivering before the sender observes a timeout.
 await consumeAccountLink('verify',raw,'',{});release();assert.deepEqual(await first,{accepted:false});
 assert.equal((await pg.query('SELECT * FROM account_action_tokens WHERE user_id=$1',[id])).rows.length,0);
 assert.ok((await pg.query('SELECT email_verified_at FROM app_users WHERE id=$1',[id])).rows[0].email_verified_at);
 await pg.query('UPDATE app_users SET email_verified_at=NULL WHERE id=$1',[id]);await pg.exec('DELETE FROM app_rate_limits');
 let finishFirst,firstStarted;const blocked=new Promise(resolve=>{finishFirst=resolve});const firstReceived=new Promise(resolve=>{firstStarted=resolve});let oldToken,newToken,calls=0;
 globalThis.fetch=async(_url,options)=>{const token=JSON.parse(options.body).text.match(/token=([a-f0-9]{64})/)[1];if(++calls===1){oldToken=token;firstStarted();await blocked;throw new Error('uncertain');}newToken=token;return {ok:true,json:async()=>({id:'accepted'})};};
 try{const earlier=requestAccountLink({headers:{'x-forwarded-for':'uncertain-b'}},'verify',email);await firstReceived;assert.deepEqual(await requestAccountLink({headers:{'x-forwarded-for':'uncertain-c'}},'verify',email),{accepted:true});finishFirst();assert.deepEqual(await earlier,{accepted:false});
 assert.notEqual(oldToken,newToken);assert.equal((await pg.query('SELECT token_hash FROM account_action_tokens WHERE user_id=$1',[id])).rows[0].token_hash,sha(newToken));
 await assert.rejects(()=>consumeAccountLink('verify',oldToken,'',{}));await consumeAccountLink('verify',newToken,'',{});
 }finally{finishFirst();globalThis.fetch=originalFetch;}
});

test('invalid origin configuration does not replace an existing account link',async()=>{
 const {requestAccountLink}=await import('../server/account-links.mjs');const id=owner.value.account.serverUserId,raw='a'.repeat(64);
 await pg.exec('DELETE FROM app_rate_limits');await pg.query("INSERT INTO account_action_tokens(user_id,purpose,token_hash,expires_at) VALUES($1,'reset',$2,now()+interval '5 minutes') ON CONFLICT(user_id,purpose) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at",[id,sha(raw)]);
 const origin=process.env.APP_ORIGIN;try{process.env.APP_ORIGIN='http://invalid.example';await assert.rejects(()=>requestAccountLink({headers:{'x-forwarded-for':'invalid-origin'}},'reset',registration.email));assert.equal((await pg.query("SELECT token_hash FROM account_action_tokens WHERE user_id=$1 AND purpose='reset'",[id])).rows[0].token_hash,sha(raw));}
 finally{process.env.APP_ORIGIN=origin;}
});
