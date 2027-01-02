import policyBundle from '../shared/legal-policies.json' with {type:'json'};
import {test,mock,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {generateKeyPair,SignJWT,jwtVerify} from 'jose';
const pg=new PGlite();
for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL('../db/'+file,import.meta.url),'utf8'));
function query(text,values=[]){return {text,values,then(resolve,reject){return pg.query(text,values).then(r=>r.rows).then(resolve,reject);}};}
function sql(parts,...values){return query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values);}
sql.transaction=async statements=>pg.transaction(async tx=>{const results=[];for(const s of statements)results.push((await tx.query(s.text,s.values)).rows);return results;});
const pair=await generateKeyPair('RS256');
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
mock.module('jose',{namedExports:{createRemoteJWKSet:()=>pair.publicKey,jwtVerify}});
process.env.DATABASE_URL='postgresql://test-only';process.env.APP_ORIGIN='https://invemon.example';process.env.NODE_ENV='production';process.env.MFA_ENCRYPTION_KEY='c'.repeat(64);
process.env.EMAIL_FROM='Invenmon <no-reply@invemon.example>';process.env.RESEND_API_KEY='test-resend-key';
let mailedCode='';const originalFetch=globalThis.fetch;globalThis.fetch=async(_url,options)=>{const message=JSON.parse(options.body);mailedCode=message.text.match(/Sign-in code: ([0-9]{6})/)?.[1]||'';return{ok:true,json:async()=>({id:'google-email-test'})};};
const clientId='test-client.apps.googleusercontent.com';process.env.GOOGLE_CLIENT_ID=clientId;
const {default:handler}=await import('../server/routes/account.mjs');
const {sha}=await import('../server/core.mjs');
const {encryptSecret}=await import('../server/mfa.mjs');
const policies={policyVersion:policyBundle.version,termsAccepted:true,privacyAcknowledged:true,riskAcknowledged:true,adultConfirmed:true,name:'Google Customer'};
let counter=0;
async function call(data,options={}){let status=200,value;const headers={};await handler({method:options.method||'POST',body:data,headers:{origin:options.origin||process.env.APP_ORIGIN,'content-type':'application/json',cookie:options.cookie,'x-forwarded-for':`google-${++counter}`}},{setHeader(k,v){headers[k.toLowerCase()]=v;},status(s){status=s;return this;},json(v){value=v;return this;}});return {status,value,headers,cookie:headers['set-cookie']?.split(';')[0]};}
async function challenge(){const result=await call({action:'google-challenge'});assert.equal(result.status,200);return result;}
async function token(nonce,extra={},key=pair.privateKey){return new SignJWT({sub:'google-subject-1',email:'google@example.com',email_verified:true,nonce,...extra}).setProtectedHeader({alg:'RS256'}).setIssuer('https://accounts.google.com').setAudience(clientId).setIssuedAt().setExpirationTime('5m').sign(key);}
async function login(c,t,data={}){return call({action:'google-auth',credential:t,...data},{cookie:c.cookie});}
let userId;
test('Google config fails closed and challenges require same-origin JSON',async()=>{
 delete process.env.GOOGLE_CLIENT_ID;assert.equal((await call({action:'google-challenge'})).status,503);process.env.GOOGLE_CLIENT_ID=clientId;
 assert.equal((await call({action:'google-challenge'},{origin:'https://evil.example'})).status,403);
 const c=await challenge();assert.ok(c.headers['set-cookie'].includes('HttpOnly; SameSite=Strict'));assert.ok(c.headers['set-cookie'].includes('; Secure'));
 const rows=(await pg.query('SELECT * FROM google_auth_challenges')).rows;assert.ok(rows.every(r=>r.nonce_hash!==c.value.nonce));
});
test('signed Google identity still requires matching browser nonce, audience, verification and expiry',async()=>{
 const c=await challenge();
 for(const claims of [{nonce:'wrong'},{email_verified:false},{azp:'other-client'},{aud:'other-client'},{iss:'https://evil.example'},{exp:1}]){
  let credential;
  if('aud' in claims||'iss' in claims||'exp' in claims){credential=await new SignJWT({sub:'x',email:'a@example.com',email_verified:true,nonce:c.value.nonce,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+60,iss:'https://accounts.google.com',aud:clientId,...claims}).setProtectedHeader({alg:'RS256'}).sign(pair.privateKey);}
  else credential=await token(c.value.nonce,claims);
  assert.equal((await login(c,credential,{mode:'signup',...policies})).status,401);
 }
 const other=await generateKeyPair('RS256');assert.equal((await login(c,await token(c.value.nonce,{},other.privateKey),{mode:'signup',...policies})).status,401);
 assert.equal((await call({action:'google-auth',credential:await token(c.value.nonce),mode:'signup',...policies})).status,401);
});
test('signup requires consent; creates a verified linked account with no usable chosen password and rejects replay',async()=>{
 await pg.query('UPDATE promotion_settings SET signup_enabled=true WHERE singleton=true');
 const c=await challenge(),credential=await token(c.value.nonce);
 assert.equal((await login(c,credential,{mode:'signup'})).status,409);
 let result=await login(c,credential,{mode:'signup',...policies,country:'United States',addressLine1:'123 Google Test Street',addressCity:'Newark',addressPostalCode:'07102'});assert.equal(result.value.emailOtpRequired,true);assert.equal(result.cookie,undefined);assert.match(mailedCode,/^[0-9]{6}$/);
 result=await login(c,credential,{mode:'signup',emailCode:mailedCode});assert.equal(result.status,200);assert.equal(result.value.account.address.line1,'123 Google Test Street');assert.equal(result.value.account.address.country,'United States');assert.equal(result.value.account.emailVerified,true);assert.equal(result.value.account.adminRole,null);assert.ok(result.cookie);
 userId=result.value.account.serverUserId;
 assert.equal((await pg.query("SELECT count(*)::int AS n FROM promotion_rewards WHERE kind='signup' AND user_id=$1 AND amount_cents=100000",[userId])).rows[0].n,1);
 assert.equal((await pg.query('SELECT * FROM account_legal_acceptances WHERE user_id=$1',[userId])).rows.length,1);
 assert.equal((await pg.query('SELECT * FROM google_identities WHERE user_id=$1',[userId])).rows[0].subject,'google-subject-1');
 assert.equal((await pg.query('SELECT count(*)::int n FROM signup_alert_jobs j JOIN admin_notifications n ON n.id=j.notification_id WHERE n.user_id=$1 AND j.processed_at IS NULL',[userId])).rows[0].n,1);
 assert.equal((await login(c,credential,{mode:'signup',...policies})).status,401);
});
test('Google login uses subject and verifies returning users with an email code',async()=>{
 let c=await challenge();let result=await login(c,await token(c.value.nonce),{mode:'login'});assert.equal(result.value.emailOtpRequired,true);assert.equal(result.value.email,'google@example.com');assert.match(mailedCode,/^\d{6}$/);result=await login(c,await token(c.value.nonce),{mode:'login',emailCode:mailedCode});assert.equal(result.status,200);assert.equal(result.value.account.serverUserId,userId);
 c=await challenge();assert.equal((await login(c,await token(c.value.nonce,{sub:'other-subject'}),{mode:'signup',...policies})).status,409);
 c=await challenge();assert.equal((await login(c,await token(c.value.nonce,{sub:'new-subject',email:'new@example.com'}),{mode:'login'})).status,409);
});
test('expired challenges and suspended accounts cannot authenticate',async()=>{
 let c=await challenge();await pg.query('UPDATE google_auth_challenges SET expires_at=now()-interval \'1 second\'');assert.equal((await login(c,await token(c.value.nonce),{mode:'login'})).status,401);
 await pg.query("UPDATE app_users SET access_status='suspended' WHERE id=$1",[userId]);c=await challenge();assert.equal((await login(c,await token(c.value.nonce),{mode:'login'})).status,401);
 await pg.query("UPDATE app_users SET access_status='active' WHERE id=$1",[userId]);
});
test('Google sign-in uses only the email code even for accounts with authenticator enrollment',async()=>{
 const secret='JBSWY3DPEHPK3PXP';await pg.query('UPDATE app_users SET mfa_secret=$2 WHERE id=$1',[userId,encryptSecret(secret,userId)]);
 const c=await challenge(),credential=await token(c.value.nonce);
 const pending=await login(c,credential,{mode:'login'});assert.equal(pending.value.emailOtpRequired,true);assert.equal(pending.value.mfaRequired,undefined);assert.equal(pending.cookie,undefined);
 const result=await login(c,credential,{mode:'login',emailCode:mailedCode});assert.equal(result.status,200);
 const sessionHash=sha(result.cookie.split('=')[1]);assert.equal((await pg.query('SELECT mfa_verified FROM app_sessions WHERE token_hash=$1',[sessionHash])).rows[0].mfa_verified,true);
});
after(async()=>{globalThis.fetch=originalFetch;delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;await pg.close();});
