import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { EMAIL_TYPES, EMAIL_TEMPLATE_TYPES, renderEmail } from '../server/email-templates.mjs';
const pg=new PGlite();
for(const file of fs.readdirSync(new URL('../db/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort())await pg.exec(fs.readFileSync(new URL(`../db/${file}`,import.meta.url),'utf8'));
function query(text,values=[]){return {text,values,then(resolve,reject){return pg.query(text,values).then(result=>result.rows).then(resolve,reject);}};}
function sql(parts,...values){return query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:''),''),values);}
sql.transaction=statements=>pg.transaction(async tx=>{const rows=[];for(const s of statements)rows.push((await tx.query(s.text,s.values)).rows);return rows;});
mock.module('@neondatabase/serverless',{namedExports:{neon:()=>sql}});
process.env.DATABASE_URL='postgresql://test-only';process.env.APP_ORIGIN='https://invemon.example';process.env.NODE_ENV='production';
const notifications=await import('../server/notifications.mjs');
const {sha}=await import('../server/core.mjs');
const {default:api}=await import('../server/routes/notifications.mjs');
const {default:worker}=await import('../server/routes/email-dispatch.mjs');
const owner=randomUUID(),other=randomUUID(),token='a'.repeat(64);
await pg.query('INSERT INTO app_users(id,email,password_hash,profile) VALUES ($1,$2,$3,$4),($5,$6,$3,$4)',[owner,'owner@example.com','unused',JSON.stringify({name:'Alex'}),other,'other@example.com']);
await pg.query("INSERT INTO app_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '1 hour')",[sha(token),owner]);
const cookie=`__Host-invemon-session=${token}`;
const originalFetch=globalThis.fetch;const calls=[];let providerStatus=200;
globalThis.fetch=async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify(providerStatus===200?{id:'provider-id'}:{message:'sensitive provider error should not be stored'}),{status:providerStatus});};
after(async()=>{globalThis.fetch=originalFetch;await pg.close();});
async function call(handler,{method='POST',data,cookieValue=cookie,authorization,origin='https://invemon.example'}={}){let status=200,result;await handler({method,body:data,headers:{origin,cookie:cookieValue,authorization,'content-type':'application/json','x-forwarded-for':'10.0.0.1'}},{setHeader(){},status(s){status=s;return this;},json(v){result=v;}});return {status,result};}
async function enqueue(type='welcome',userId=owner,key=randomUUID()){return notifications.notificationInsert(sql,userId,type,{name:'Alex',reference:'SAMPLE'},key);}
async function clear(){await pg.query('DELETE FROM email_outbox');calls.length=0;providerStatus=200;}
test('email sign-in OTP template renders the one-time code and expiry clearly',()=>{
 const mail=renderEmail('login_otp',{name:'Alex',code:'482916'},'https://invemon.example');
 assert.equal(mail.subject,'Your Invenmon sign-in code');assert.match(mail.html,/482916/);assert.match(mail.text,/Sign-in code: 482916/);assert.match(mail.text,/expires in 10 minutes/);assert.ok(mail.text.includes('https://invemon.example/#login'));
 assert.equal(renderEmail('login_otp',{code:'<script>'}).text.includes('<script>'),false);
});
test('every branded HTML/plain-text template has supported art and safe links',()=>{
 const images=new Set();
 for(const type of EMAIL_TEMPLATE_TYPES){
  const email=renderEmail(type,{name:'<script>alert("x")</script>',reference:'<img src=x>',occurredAt:'not-a-date',token:'a'.repeat(64)});
  assert.ok(email.subject);assert.ok(email.text.includes('Never share'));assert.ok(email.html.length<45000);
  assert.equal(email.html.includes('<script>'),false);assert.equal(email.html.includes('<img src=x>'),false);
  assert.match(email.html,/role="presentation"/);assert.match(email.html,/invenmon-icon.png/);assert.ok(fs.existsSync(new URL('../public/assets/email/invenmon-icon.png',import.meta.url)));
  const art=type==='login_otp'?'sign_in':type==='invite_setup'?'welcome':type==='trade_settled'?'workspace_saved':(type.startsWith('withdrawal_')||type.startsWith('payment_')||type.startsWith('admin_')||type.startsWith('promotion_reward_')||type==='secure_message'||type==='account_notice'||type==='deposit_credited')?'support_received':type;
  assert.ok(email.html.includes(`/assets/email/${art}.png`));images.add(type);
  assert.ok(fs.existsSync(new URL(`../public/assets/email/${art}.png`,import.meta.url)));
  assert.ok(email.html.includes(type==='login_otp'?'/#login':['verify','reset','invite_setup'].includes(type)?`/#${type==='invite_setup'?'reset':type}?token=${'a'.repeat(64)}`:['admin_signup_alert','admin_payment_alert'].includes(type)?'/#admin':['support_received','secure_message'].includes(type)?'/#support':'/#dashboard'));
 }
 assert.equal(images.size,35);
 assert.throws(()=>renderEmail('unknown'));
 assert.throws(()=>renderEmail('welcome',{},'javascript:alert(1)'));
});
test('invitation clearly describes setup, separate verification, expiry and security',()=>{
 const message=renderEmail('invite_setup',{token:'a'.repeat(64)},'https://invemon.example');
 assert.match(message.subject,/invited/i);assert.match(message.text,/separate verification link/i);assert.match(message.text,/30 minutes/i);assert.match(message.text,/#reset\?token=/);assert.match(message.text,/Never share/i);
});
test('configuration missing never performs a send; outbox event deduplicates',async()=>{
 delete process.env.RESEND_API_KEY;await clear();const key=randomUUID();await enqueue('welcome',owner,key);await enqueue('welcome',owner,key);assert.equal((await pg.query('SELECT * FROM email_outbox')).rows.length,1);assert.equal((await notifications.dispatchNotifications()).configured,false);assert.equal(calls.length,0);
 process.env.RESEND_API_KEY='test-provider-key';process.env.EMAIL_FROM='Invemon <notifications@example.com>';
});
test('delivery is owner-scoped, uses stored recipient and stable provider idempotency key',async()=>{
 await clear();const [row]=await enqueue();await enqueue('welcome',other);const result=await notifications.dispatchNotifications({userId:owner});assert.equal(result.accepted,1);assert.equal(calls.length,1);assert.equal(calls[0].url,'https://api.resend.com/emails');assert.deepEqual(JSON.parse(calls[0].options.body).to,['owner@example.com']);assert.equal(calls[0].options.headers['Idempotency-Key'],`invemon-${row.id}`);
 const status=(await pg.query('SELECT status FROM email_outbox WHERE id=$1',[row.id])).rows[0].status;assert.equal(status,'accepted');await notifications.dispatchNotifications({userId:owner});assert.equal(calls.length,1);
});
test('optional email preferences are enforced both at enqueue and after opt-out',async()=>{
 await clear();assert.equal((await enqueue('workspace_saved')).length,0);
 await pg.query('INSERT INTO email_preferences(user_id,support_received) VALUES ($1,true) ON CONFLICT(user_id) DO UPDATE SET support_received=true',[owner]);const [row]=await enqueue('support_received');await pg.query('UPDATE email_preferences SET support_received=false WHERE user_id=$1',[owner]);await notifications.dispatchNotifications({userId:owner});assert.equal(calls.length,0);assert.equal((await pg.query('SELECT status FROM email_outbox WHERE id=$1',[row.id])).rows[0].status,'skipped');
});
test('transient errors retry with the same key; permanent errors stop; expired messages do not send',async()=>{
 await clear();providerStatus=503;const [row]=await enqueue();await notifications.dispatchNotifications({userId:owner});let status=(await pg.query('SELECT * FROM email_outbox WHERE id=$1',[row.id])).rows[0];assert.equal(status.status,'pending');assert.equal(status.attempts,1);assert.equal(status.last_error,'provider_http_503');await pg.query('UPDATE email_outbox SET next_attempt_at=now() WHERE id=$1',[row.id]);providerStatus=200;await notifications.dispatchNotifications({userId:owner});assert.equal(calls[0].options.headers['Idempotency-Key'],calls[1].options.headers['Idempotency-Key']);assert.equal((await pg.query('SELECT status FROM email_outbox WHERE id=$1',[row.id])).rows[0].status,'accepted');
 await clear();providerStatus=422;const [bad]=await enqueue();await notifications.dispatchNotifications({userId:owner});assert.equal((await pg.query('SELECT status FROM email_outbox WHERE id=$1',[bad.id])).rows[0].status,'failed');
 await clear();const [old]=await enqueue();await pg.query("UPDATE email_outbox SET created_at=now()-interval '24 hours' WHERE id=$1",[old.id]);await notifications.dispatchNotifications({userId:owner});assert.equal(calls.length,0);assert.equal((await pg.query('SELECT status FROM email_outbox WHERE id=$1',[old.id])).rows[0].status,'expired');
});
test('concurrent workers claim each pending event only once',async()=>{
 await clear();await enqueue();await Promise.all([notifications.dispatchNotifications({userId:owner}),notifications.dispatchNotifications({userId:owner})]);assert.equal(calls.length,1);
});
test('notification API auth, owner history, preference validation and self-only preview cooldown',async()=>{
 await clear();assert.equal((await call(api,{method:'GET',cookieValue:''})).status,401);assert.equal((await call(api,{data:{action:'preferences'},origin:'https://evil.example'})).status,403);
 assert.equal((await call(api,{data:{action:'preferences',preferences:{sign_in:'true'}}})).status,400);
 let result=await call(api,{data:{action:'preferences',preferences:{sign_in:true,support_received:true,workspace_saved:true}}});assert.equal(result.status,200);
 await enqueue('welcome',other);result=await call(api,{method:'GET'});assert.equal(result.result.history.length,0);
 result=await call(api,{data:{action:'preview',to:'attacker@example.com',html:'<script>bad</script>'}});assert.equal(result.status,202);assert.equal(result.result.status,'accepted');assert.deepEqual(JSON.parse(calls[0].options.body).to,['owner@example.com']);assert.equal((await call(api,{data:{action:'preview'}})).status,429);
 const history=await call(api,{method:'GET'});assert.equal(history.result.history.length,1);assert.equal(history.result.history[0].payload,undefined);assert.equal(history.result.history[0].provider_id,undefined);
});
test('transactional emails deliver despite optional opt-outs and use stored recipient only',async()=>{
 await clear();await pg.query('UPDATE email_preferences SET sign_in=false,support_received=false,workspace_saved=false WHERE user_id=$1',[owner]);
 await enqueue('trade_settled');await enqueue('withdrawal_approved');
 const sent=await notifications.dispatchNotifications({userId:owner});assert.equal(sent.accepted,2);
 assert.ok(calls.every(c=>JSON.parse(c.options.body).to[0]==='owner@example.com'));
 assert.ok(calls.some(c=>JSON.parse(c.options.body).text.includes('Approval is not payment')));
});

test('worker status is authenticated, bounded, private and best effort',async()=>{
 await clear();await pg.exec('DELETE FROM email_worker_status');process.env.CRON_SECRET='w'.repeat(48);
 const auth=`Bearer ${process.env.CRON_SECRET}`;
 assert.equal((await call(worker,{method:'GET',authorization:'Bearer incorrect'})).status,401);assert.equal((await pg.query('SELECT count(*)::int n FROM email_worker_status')).rows[0].n,0);
 delete process.env.RESEND_API_KEY;assert.equal((await call(worker,{method:'GET',authorization:auth})).status,200);
 let status=(await pg.query('SELECT * FROM email_worker_status')).rows[0];assert.equal(status.outcome,'not_configured');assert.equal(status.accepted,0);assert.equal(status.failed,0);
 process.env.RESEND_API_KEY='test-provider-key';await enqueue('welcome',other);const worked=await call(worker,{method:'POST',authorization:auth});assert.equal(worked.status,200);assert.equal(worked.result.accepted,1);
 status=(await pg.query('SELECT * FROM email_worker_status')).rows[0];assert.equal(status.outcome,'completed');assert.equal(status.accepted,1);assert.equal(status.failed,0);assert.equal(status.skipped,0);assert.deepEqual(Object.keys(status).sort(),['accepted','completed_at','failed','outcome','singleton','skipped']);assert.equal(JSON.stringify(status).includes(process.env.CRON_SECRET),false);
 await pg.exec("CREATE FUNCTION fail_worker_dispatch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'private failure'; END; $$; CREATE TRIGGER fail_worker_dispatch BEFORE UPDATE ON email_outbox FOR EACH STATEMENT EXECUTE FUNCTION fail_worker_dispatch()");
 try{assert.equal((await call(worker,{method:'GET',authorization:auth})).status,500);}finally{await pg.exec('DROP TRIGGER fail_worker_dispatch ON email_outbox; DROP FUNCTION fail_worker_dispatch()');}
 status=(await pg.query('SELECT * FROM email_worker_status')).rows[0];assert.equal(status.outcome,'error');assert.equal(status.accepted,null);assert.equal(JSON.stringify(status).includes('private failure'),false);
 await pg.exec("CREATE FUNCTION fail_worker_metric() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'metric failure'; END; $$; CREATE TRIGGER fail_worker_metric BEFORE INSERT ON email_worker_status FOR EACH STATEMENT EXECUTE FUNCTION fail_worker_metric()");
 try{await enqueue('welcome',other);const result=await call(worker,{method:'GET',authorization:auth});assert.equal(result.status,200);assert.equal(result.result.accepted,1);}finally{await pg.exec('DROP TRIGGER fail_worker_metric ON email_worker_status; DROP FUNCTION fail_worker_metric()');}
 assert.equal((await pg.query('SELECT outcome FROM email_worker_status')).rows[0].outcome,'error','metric failure must not claim a new status');
});

test('retry endpoint requires a strong bearer secret; account deletion cascades email data',async()=>{
 delete process.env.CRON_SECRET;assert.equal((await call(worker,{method:'GET'})).status,503);process.env.CRON_SECRET='x'.repeat(48);assert.equal((await call(worker,{method:'GET',authorization:'Bearer wrong'})).status,401);assert.equal((await call(worker,{method:'GET',authorization:`Bearer ${process.env.CRON_SECRET}`})).status,200);
 await pg.query('DELETE FROM app_users WHERE id=$1',[owner]);assert.equal((await pg.query('SELECT * FROM email_outbox WHERE user_id=$1',[owner])).rows.length,0);assert.equal((await pg.query('SELECT * FROM email_preferences WHERE user_id=$1',[owner])).rows.length,0);
});

test('production deposit emails follow ledger credit only, deduplicate and exclude sandbox',async()=>{
 await clear();
 const request=randomUUID(),sandbox=randomUUID();
 await pg.query("INSERT INTO funding_requests(id,user_id,environment,amount_usd,provider_id) VALUES($1,$2,'production',25,'email-invoice'),($3,$2,'sandbox',25,'sandbox-email-invoice')",[request,other,sandbox]);
 await pg.query("UPDATE funding_requests SET provider_status='finished',reconciliation_status='provider_verified' WHERE id=$1",[request]);
 assert.equal((await pg.query('SELECT count(*) FROM email_outbox')).rows[0].count,0,'provider status alone is not a credit');
 await pg.query("SELECT reconcile_production_deposit($1,'99981','email-invoice','finished',25,'email-test-evidence')",[request]);
 await pg.query("SELECT reconcile_production_deposit($1,'99981','email-invoice','finished',25,'email-test-evidence')",[request]);
 await pg.query("UPDATE funding_requests SET provider_status='failed' WHERE id IN ($1,$2)",[request,sandbox]);
 const rows=(await pg.query('SELECT * FROM email_outbox')).rows;assert.equal(rows.length,1);assert.equal(rows[0].type,'deposit_credited');assert.equal(rows[0].user_id,other);
 assert.deepEqual(Object.keys(rows[0].payload).sort(),['occurredAt','reference']);
 const delivered=await notifications.dispatchNotifications({userId:other});assert.equal(delivered.accepted,1);
 assert.deepEqual(JSON.parse(calls[0].options.body).to,['other@example.com']);
});
test('failure and expiry notifications are once per production request/status, no credit or refund claim',async()=>{
 await clear();const request=randomUUID();
 await pg.query("INSERT INTO funding_requests(id,user_id,environment,amount_usd) VALUES($1,$2,'production',25)",[request,other]);
 for(const state of ['failed','failed','waiting','failed','expired'])await pg.query('UPDATE funding_requests SET provider_status=$1 WHERE id=$2',[state,request]);
 const rows=(await pg.query('SELECT * FROM email_outbox ORDER BY type')).rows;assert.deepEqual(rows.map(r=>r.type),['payment_expired','payment_failed']);
 for(const row of rows){const mail=renderEmail(row.type,row.payload);assert.match(mail.text,/No deposit credit is confirmed/);assert.match(mail.text,/does not initiate or confirm a refund/);}
});
test('a failed deposit-email enqueue rolls back the journal and credit atomically',async()=>{
 await clear();const request=randomUUID();await pg.query("INSERT INTO funding_requests(id,user_id,environment,amount_usd,provider_id) VALUES($1,$2,'production',25,'rollback-email-invoice')",[request,other]);
 await pg.exec("CREATE FUNCTION reject_deposit_mail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'email queue unavailable'; END; $$;CREATE TRIGGER reject_deposit_mail BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION reject_deposit_mail()");
 try{await assert.rejects(pg.query("SELECT reconcile_production_deposit($1,'99982','rollback-email-invoice','finished',25,'test')",[request]),/email queue unavailable/);}
 finally{await pg.exec('DROP TRIGGER reject_deposit_mail ON email_outbox');}
 assert.equal((await pg.query('SELECT credited_journal_id FROM funding_requests WHERE id=$1',[request])).rows[0].credited_journal_id,null);
 assert.equal((await pg.query("SELECT count(*) FROM ledger_journals WHERE posting_key='nowpayments-deposit:99982'")).rows[0].count,0);
});

test('migration 018 reapplication preserves queued funding email types',async()=>{
 for(const type of ['deposit_credited','payment_failed','payment_expired'])await enqueue(type,other);
 await pg.exec(fs.readFileSync(new URL('../db/018_transaction_emails.sql',import.meta.url),'utf8'));
 await pg.exec(fs.readFileSync(new URL('../db/023_funding_emails.sql',import.meta.url),'utf8'));
});

test('promotion templates show exact snapshot amounts, instructions, status and restrictions safely',()=>{
 for(const kind of ['signup','referrer','invitee'])for(const status of ['pending','approved','rejected']){
  const mail=renderEmail(`promotion_reward_${status}`,{name:'<script>alert(1)</script>',reference:'<img src=x>',amountCents:'250025',rewardKind:kind},'https://invemon.example');
  for(const output of [mail.text,mail.html]){
   assert.ok(output.includes('$2,500.25'));assert.match(output,/Dashboard/);
   assert.doesNotMatch(output,/admin/i);
   if(status==='rejected'){
    assert.match(output,/not approved/);assert.match(output,/reversed/);assert.match(output,/USD balance/);assert.doesNotMatch(output,/withdrawable/);
   }else{
    assert.match(output,/USD portfolio balance/);
    if(status==='pending')assert.match(output,/locked/);
    else assert.match(output,/withdrawable/);
   }
   if(status!=='rejected')assert.match(output,/withdraw/);
   if(status==='pending'&&kind!=='signup')assert.match(output,/first qualifying deposit/);
  }
  assert.doesNotMatch(mail.subject,/admin/i);assert.ok(!mail.html.includes('<script>'));assert.ok(!mail.html.includes('<img src=x>'));
 }
 assert.ok(renderEmail('promotion_reward_pending',{amountCents:'<img>',rewardKind:'<script>'}).text.includes('An amount'));
});

test('promotion delivery skips stale pending notices and sends final decision to owner',async()=>{
 await clear();
 const reward=randomUUID(),administrator=randomUUID();
 await pg.query("INSERT INTO app_users(id,email,password_hash,profile) VALUES($1,'admin-promotion@example.invalid','unused','{}')",[administrator]);
 await pg.query("INSERT INTO promotion_rewards(id,kind,subject_id,user_id,amount_cents) VALUES($1,'signup',$2,$2,12345)",[reward,other]);
 await pg.query("INSERT INTO promotion_decisions(reward_id,decision,actor_id,note) VALUES($1,'rejected',$2,'private review note')",[reward,administrator]);
 const sent=await notifications.dispatchNotifications({userId:other});assert.equal(sent.accepted,1);assert.equal(sent.skipped,1);assert.equal(calls.length,1);
 const content=JSON.parse(calls[0].options.body);assert.deepEqual(content.to,['other@example.com']);assert.match(content.text,/\$123\.45/);assert.match(content.text,/not approved/);assert.ok(!content.text.includes('private review note'));
 const rows=(await pg.query("SELECT type,status FROM email_outbox WHERE payload->>'reference'=$1 ORDER BY type",[reward])).rows;
 assert.deepEqual(rows.map(r=>[r.type,r.status]),[['promotion_reward_pending','skipped'],['promotion_reward_rejected','accepted']]);
});

test('pending reward delivery retries with the same idempotency key and recorded amount',async()=>{
 await clear();const person=randomUUID(),reward=randomUUID();
 await pg.query("INSERT INTO app_users(id,email,password_hash,profile) VALUES($1,'pending-reward@example.invalid','unused','{}')",[person]);
 await pg.query("INSERT INTO promotion_rewards(id,kind,subject_id,user_id,amount_cents) VALUES($1,'signup',$2,$2,5000)",[reward,person]);
 providerStatus=503;assert.equal((await notifications.dispatchNotifications({userId:person})).failed,1);
 await pg.query("UPDATE email_outbox SET next_attempt_at=now() WHERE user_id=$1",[person]);providerStatus=200;
 assert.equal((await notifications.dispatchNotifications({userId:person})).accepted,1);assert.equal(calls.length,2);
 assert.equal(calls[0].options.headers['Idempotency-Key'],calls[1].options.headers['Idempotency-Key']);
 const content=JSON.parse(calls[1].options.body);assert.deepEqual(content.to,['pending-reward@example.invalid']);assert.match(content.text,/\$50\.00/);assert.match(content.text,/locked/);
});
