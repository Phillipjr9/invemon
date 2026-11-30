import {test,mock,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const pg=new PGlite();after(()=>pg.close());
for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL(`../db/${file}`,import.meta.url),'utf8'));
function query(text,values=[]){return{text,values,then(resolve,reject){return pg.query(text,values).then(r=>r.rows).then(resolve,reject);}};}
const sql=(parts,...values)=>query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values);
sql.transaction=statements=>pg.transaction(async tx=>{const rows=[];for(const statement of statements)rows.push((await tx.query(statement.text,statement.values)).rows);return rows;});
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test-only';process.env.APP_ORIGIN='https://invemon.example';process.env.NODE_ENV='production';
delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;delete process.env.ADMIN_SIGNUP_ALERT_IDS;
const {hashPassword,sha}=await import('../server/core.mjs');
const {default:adminHandler}=await import('../server/routes/admin.mjs');
const {default:accountHandler}=await import('../server/routes/account.mjs');
const {queueAdminSignupAlerts,adminSignupAlertPayload}=await import('../server/admin-notifications.mjs');
const {renderEmail}=await import('../server/email-templates.mjs');
const {POLICY_VERSION,POLICY_DIGEST}=await import('../server/legal.mjs');
const password='Admin signup test password only!';
const admin=randomUUID(),limited=randomUUID(),unverified=randomUUID(),customerA=randomUUID(),customerB=randomUUID();
const adminToken='a'.repeat(64),limitedToken='b'.repeat(64),customerToken='c'.repeat(64);
const profile={
 name:'Jordan Example',country:'United States',plan:'Free',risk:'Growth',goal:'Retirement',monthlyAmount:'450',
 address:{line1:'123 Test Street',line2:'Unit 2',city:'Newark',region:'New Jersey',postalCode:'07102',country:'United States'},
};
await pg.query("INSERT INTO app_users(id,email,password_hash,profile,email_verified_at,mfa_secret) VALUES($1,'super@example.com',$2,$3,now(),'test-secret'),($4,'limited@example.com',$2,$3,now(),'test-secret'),($5,'unverified@example.com',$2,$3,NULL,NULL)",
 [admin,await hashPassword(password),JSON.stringify({name:'Administrator'}),limited,unverified]);
const customerHash=await hashPassword(password);
for(const [id,email,name]of [[customerA,'first.customer@example.com','First Customer'],[customerB,'assigned.customer@example.com','Assigned Customer']])await pg.query("INSERT INTO app_users(id,email,password_hash,profile,email_verified_at,mfa_secret) VALUES($1,$2,$3,$4,now(),'test-secret')",[id,email,customerHash,JSON.stringify({...profile,name})]);
await pg.query("INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES($1,true,'[\"customers\"]',1,$2)",[limited,admin]);
await pg.query('INSERT INTO customer_admin_assignments(user_id,owner_id) VALUES($1,$2)',[customerB,limited]);
for(const [id,token]of [[admin,adminToken],[limited,limitedToken],[customerA,customerToken]])await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at,mfa_verified) VALUES($1,$2,now()+interval '1 hour',true)",[sha(token),id]);
await pg.query("INSERT INTO legal_policy_bundles(version,digest,documents) VALUES($1,$2,'{}'::jsonb) ON CONFLICT DO NOTHING",[POLICY_VERSION,POLICY_DIGEST]);
await pg.query("INSERT INTO account_legal_acceptances(user_id,policy_version,policy_digest,terms_accepted,privacy_acknowledged,risk_acknowledged,adult_confirmed,source) VALUES($1,$2,$3,true,true,true,true,'signup')",[customerA,POLICY_VERSION,POLICY_DIGEST]);
// Administrator accounts also create sign-up notifications; remove those two so
// the assertions describe customer sign-ups only.
await pg.query('DELETE FROM admin_notifications WHERE user_id IN ($1,$2,$3)',[admin,limited,unverified]);
process.env.SUPER_ADMIN_IDS=admin;
let calls=0;
async function call(handler,{method='GET',query={},data,auth=adminToken,origin='https://invemon.example'}={}){
 let status=200,body;
 await handler({method,query,body:data,headers:{origin,'content-type':'application/json','x-forwarded-for':`signup-${++calls}`,cookie:auth?`__Host-invemon-session=${auth}`:''}},
  {setHeader(){},status(n){status=n;return this;},json(value){body=value;return this;}});
 return {status,body};
}
const signups=(options={})=>call(adminHandler,{query:{view:'signups',...options},...options});

test('every account insert records one sign-up notification with the submitted profile',async()=>{
 assert.equal((await pg.query("SELECT count(*) FROM admin_notifications WHERE kind='signup'")).rows[0].count,2);
 const row=(await pg.query('SELECT payload,created_at FROM admin_notifications WHERE user_id=$1',[customerA])).rows[0];
 assert.equal(row.payload.email,'first.customer@example.com');assert.equal(row.payload.name,'First Customer');assert.equal(row.payload.profile.address.city,'Newark');assert.equal(row.payload.emailVerified,true);
 assert.equal(row.payload.password_hash,undefined);assert.equal(row.payload.mfa_secret,undefined);
 await assert.rejects(pg.query("INSERT INTO admin_notifications(id,kind,user_id) VALUES($1,'signup',$2)",[randomUUID(),customerA]),/duplicate key|unique/);
});

test('Super Admin sees every sign-up with complete details and no authentication secrets',async()=>{
 const result=await signups();assert.equal(result.status,200);
 assert.equal(result.body.notifications.length,2);assert.equal(result.body.unreadCount,2);
 const first=result.body.notifications.find(entry=>entry.user_id===customerA);
 assert.equal(first.email,'first.customer@example.com');assert.equal(first.profile.name,'First Customer');assert.equal(first.profile.address.line1,'123 Test Street');
 assert.equal(first.profile.risk,'Growth');assert.equal(first.profile.monthlyAmount,'450');assert.equal(first.profile.goal,'Retirement');
 assert.equal(first.email_verified,true);assert.equal(first.signup_email_verified,true);assert.equal(first.mfa_enabled,true);assert.equal(first.google_linked,false);assert.equal(first.read,false);
 assert.equal(first.policy_version,POLICY_VERSION);assert.equal(first.policy_source,'signup');
 const rendered=JSON.stringify(result.body);
 for(const forbidden of ['password_hash','mfa_secret','token_hash','scrypt:'])assert.equal(rendered.includes(forbidden),false);
});

test('limited Administrators see only assigned customer sign-ups and deny non-staff',async()=>{
 const denied=await call(adminHandler,{auth:customerToken});assert.equal(denied.status,403);
 assert.equal((await call(adminHandler,{auth:''})).status,401);
 const result=await call(adminHandler,{query:{view:'signups'},auth:limitedToken});
 assert.equal(result.status,200);assert.equal(result.body.notifications.length,1);assert.equal(result.body.notifications[0].user_id,customerB);
 assert.equal(result.body.notifications[0].assigned_admin_email,'limited@example.com');
});

test('read state is personal to each Administrator and every operation is validated',async()=>{
 const read=await call(adminHandler,{method:'POST',auth:limitedToken,data:{action:'signup-notifications',operation:'read',id:(await pg.query('SELECT id FROM admin_notifications WHERE user_id=$1',[customerB])).rows[0].id}});
 assert.equal(read.status,200);assert.equal(read.body.unreadCount,0);
 assert.equal((await signups({auth:''})).status,401);
 const superView=await call(adminHandler,{query:{view:'signups'}});assert.equal(superView.body.unreadCount,2,'Super Admin read state is independent');
 assert.equal((await call(adminHandler,{method:'POST',data:{action:'signup-notifications',operation:'read',id:'not-a-uuid'}})).status,400);
 assert.equal((await call(adminHandler,{method:'POST',data:{action:'signup-notifications',operation:'read',id:randomUUID()}})).status,404);
 assert.equal((await call(adminHandler,{method:'POST',data:{action:'signup-notifications',operation:'rewrite'}})).status,400);
 const all=await call(adminHandler,{method:'POST',data:{action:'signup-notifications',operation:'read-all'}});assert.equal(all.status,200);assert.equal(all.body.unreadCount,0);
 assert.equal((await pg.query('SELECT count(*) FROM admin_notification_reads WHERE admin_id=$1',[admin])).rows[0].count,2);
});

test('cursor pagination preserves newest-first order and rejects invalid cursors',async()=>{
 const first=await signups();assert.equal(first.body.nextCursor,null);
 assert.equal((await signups({before:'bad-cursor'})).status,400);
 const oldest=(await pg.query("SELECT id FROM admin_notifications WHERE user_id=$1",[customerA])).rows[0].id;
 const page=await signups({before:oldest});assert.equal(page.status,200);assert.equal(page.body.notifications.some(entry=>entry.user_id===customerA),false);
});

test('optional email alert requires opt-in and Super Admin, excludes ordinary and scoped staff, and is deduplicated',async()=>{
 process.env.ADMIN_SIGNUP_ALERT_IDS=[admin,limited,unverified,customerA,'not-a-uuid'].join(',');
 const assignedProfile={...profile,name:'Assigned Customer'};
 const count=await queueAdminSignupAlerts(sql,{userId:customerB,email:'assigned.customer@example.com',profile:assignedProfile,emailVerified:true,method:'Email and password'});
 assert.equal(count,1);
 assert.equal(await queueAdminSignupAlerts(sql,{userId:customerB,email:'assigned.customer@example.com',profile:assignedProfile,emailVerified:true,method:'Email and password'}),0);
 const rows=(await pg.query("SELECT user_id,type,payload FROM email_outbox WHERE type='admin_signup_alert' ORDER BY user_id")).rows;
 assert.equal(rows.length,1);assert.deepEqual(new Set(rows.map(row=>row.user_id)),new Set([admin]));
 const target=rows.find(row=>row.user_id===admin);
 assert.ok(target.payload.details.some(([label,value])=>label==='Residential address'&&value.includes('123 Test Street')));
 assert.ok(target.payload.details.some(([label,value])=>label==='Planned monthly amount'&&value==='$450'));
 const mail=renderEmail('admin_signup_alert',target.payload,'https://invemon.example');
 assert.match(mail.subject,/Assigned Customer/);assert.match(mail.text,/123 Test Street/);assert.match(mail.text,/Internal Administrator notification/);
 assert.equal(mail.html.includes('<script>'),false);
 delete process.env.ADMIN_SIGNUP_ALERT_IDS;
});

test('email eligibility uses the same exact Super Admin ID comparison as authorization',async()=>{
 process.env.SUPER_ADMIN_IDS=admin.toUpperCase();process.env.ADMIN_SIGNUP_ALERT_IDS=admin;
 assert.equal(await queueAdminSignupAlerts(sql,{userId:customerA,email:'first.customer@example.com',profile}),0);
 process.env.SUPER_ADMIN_IDS=admin;delete process.env.ADMIN_SIGNUP_ALERT_IDS;
});

test('a configured Super Admin is still excluded without verified email and MFA',async()=>{
 process.env.SUPER_ADMIN_IDS=[admin,unverified].join(',');
 process.env.ADMIN_SIGNUP_ALERT_IDS=unverified;
 assert.equal(await queueAdminSignupAlerts(sql,{userId:customerA,email:'first.customer@example.com',profile}),0);
 assert.equal((await pg.query("SELECT count(*) FROM email_outbox WHERE type='admin_signup_alert' AND user_id=$1",[unverified])).rows[0].count,0);
 process.env.SUPER_ADMIN_IDS=admin;delete process.env.ADMIN_SIGNUP_ALERT_IDS;
});

test('real sign-up creates the inbox record and queues alerts without blocking creation',async()=>{
 process.env.ADMIN_SIGNUP_ALERT_IDS=[admin,limited,unverified].join(',');
 const registration={action:'register',policyVersion:POLICY_VERSION,termsAccepted:true,privacyAcknowledged:true,riskAcknowledged:true,adultConfirmed:true,
  email:'new.registration@example.com',password:'another long unique password!',name:'New Registration',country:'Canada',risk:'Balanced',goal:'Wealth building',monthlyAmount:'900',
  address:{line1:'9 Signup Lane',city:'Toronto',region:'Ontario',postalCode:'M5V 1A1',country:'Canada'}};
 const response=await call(accountHandler,{method:'POST',auth:'',data:registration,origin:process.env.APP_ORIGIN});
 assert.equal(response.status,201);
 const id=response.body.account.serverUserId;
 const notification=(await pg.query('SELECT payload FROM admin_notifications WHERE user_id=$1',[id])).rows[0];
 assert.equal(notification.payload.profile.address.line1,'9 Signup Lane');assert.equal(notification.payload.name,'New Registration');
 assert.equal(notification.payload.emailVerified,false);
 const alerts=(await pg.query("SELECT user_id,payload FROM email_outbox WHERE type='admin_signup_alert' AND payload->>'reference'=$1",[id])).rows;
 assert.equal(alerts.length,1,'only opted-in, verified, MFA-enabled Super Admins receive global signup details');
 assert.ok(alerts.every(row=>row.user_id!==id));
 assert.ok(alerts[0].payload.details.some(([label,value])=>label==='Sign-up method'&&value==='Email and password'));
 assert.equal((await pg.query('SELECT count(*) FROM admin_notifications WHERE user_id=$1',[id])).rows[0].count,1);
 delete process.env.ADMIN_SIGNUP_ALERT_IDS;
});

test('migration reapplication backfills existing accounts without duplicating notifications',async()=>{
 await pg.query('DELETE FROM admin_notifications WHERE user_id=$1',[customerA]);
 assert.equal((await pg.query('SELECT count(*) FROM admin_notifications WHERE user_id=$1',[customerA])).rows[0].count,0);
 await pg.exec(fs.readFileSync(new URL('../db/032_admin_signup_notifications.sql',import.meta.url),'utf8'));
 assert.equal((await pg.query('SELECT count(*) FROM admin_notifications WHERE user_id=$1',[customerA])).rows[0].count,1);
 assert.equal((await pg.query("SELECT count(*) FROM admin_notifications WHERE kind='signup'")).rows[0].count,(await pg.query('SELECT count(*) FROM app_users')).rows[0].count);
});

const originalFetch=globalThis.fetch;const sent=[];
globalThis.fetch=async(url,options)=>{sent.push({url,options});return new Response(JSON.stringify({id:'provider-alert-id'}),{status:200});};
test('queued sign-up alerts deliver to the stored Administrator address through the existing worker',async()=>{
 process.env.RESEND_API_KEY='test-provider-key';process.env.EMAIL_FROM='Invemon <notifications@example.com>';process.env.ADMIN_SIGNUP_ALERT_IDS=[admin,limited].join(',');
 const {dispatchNotifications}=await import('../server/notifications.mjs');
 const result=await dispatchNotifications({userId:admin,limit:10});assert.equal(result.accepted>=1,true);
 const alerts=sent.map(call=>JSON.parse(call.options.body)).filter(body=>body.to?.[0]==='super@example.com');
 const alert=alerts.find(body=>body.text.includes('new.registration@example.com'));
 assert.ok(alert);assert.match(alert.text,/Internal Administrator notification/);
 assert.match(alert.text,/Email address: new.registration@example.com/);
 // Revoking Super Admin status prevents an opted-in recipient's pending alert.
 const pending=randomUUID();await pg.query("INSERT INTO email_outbox(id,user_id,event_key,type,payload) VALUES($1,$2,$3,'admin_signup_alert','{}'::jsonb)",[pending,admin,'revoked-alert']);
 process.env.SUPER_ADMIN_IDS='';
 const before=sent.length;
 await dispatchNotifications({userId:admin,limit:3});
 assert.equal((await pg.query('SELECT status FROM email_outbox WHERE id=$1',[pending])).rows[0].status,'skipped');
 assert.equal(sent.length,before);
 process.env.SUPER_ADMIN_IDS=admin;
 // Removing the explicit opt-in also revokes pending delivery.
 const pendingOptIn=randomUUID();await pg.query("INSERT INTO email_outbox(id,user_id,event_key,type,payload) VALUES($1,$2,$3,'admin_signup_alert','{}'::jsonb)",[pendingOptIn,admin,'revoked-opt-in']);
 delete process.env.ADMIN_SIGNUP_ALERT_IDS;
 await dispatchNotifications({userId:admin,limit:3});
 assert.equal((await pg.query('SELECT status FROM email_outbox WHERE id=$1',[pendingOptIn])).rows[0].status,'skipped');
 delete process.env.RESEND_API_KEY;delete process.env.EMAIL_FROM;
 globalThis.fetch=originalFetch;
});
